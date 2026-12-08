import * as o from 'react';
import * as t from 'react/jsx-runtime';
const sm = {
  drive: ["M5.5 5.5h13l3 9h-19l3-9Z", "M2.5 14.5v4a1 1 0 0 0 1 1h17a1 1 0 0 0 1-1v-4", "M16 17h.01M18.5 17h.01"],
  cloud: ["M7 18.5h10a4.5 4.5 0 0 0 .6-8.96A5.8 5.8 0 0 0 6.3 8.2 5.2 5.2 0 0 0 7 18.5Z"],
  chip: ["M7 7h10v10H7V7Z", "M10 10h4v4h-4v-4Z", "M9 3v4M15 3v4M9 17v4M15 17v4M3 9h4M3 15h4M17 9h4M17 15h4"],
  wechat: ["M8.8 5C5.6 5 3 7 3 9.5c0 1.4.8 2.7 2.1 3.5L4.5 15l2.5-1.1c.6.1 1.2.2 1.8.2 3.2 0 5.8-2 5.8-4.6S12 5 8.8 5Z", "M15.6 9c3 0 5.4 1.9 5.4 4.3 0 1.3-.7 2.4-1.9 3.2l.5 1.8-2.3-1a8 8 0 0 1-1.7.2c-3 0-5.4-1.9-5.4-4.3S12.6 9 15.6 9Z", "M7 8.7h.01", "M10.5 8.7h.01", "M14 12.6h.01", "M17.5 12.6h.01"],
  chat: ["M12 3a8 8 0 0 1 8 8 8 8 0 0 1-8 8H5.6a.6.6 0 0 1-.42-1.03l1.2-1.18A8 8 0 1 1 12 3Z", "M9 11h6", "M9 8.5h6"],
  case: ["M7 3h8l4 4v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z", "M15 3v4h4", "M9.5 12h5", "M9.5 15.5h5"],
  doc: ["M6 4h9l4 4v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z", "M14 4v5h5", "M9 13h6", "M9 16.5h4"],
  calendar: ["M4 6.5A1.5 1.5 0 0 1 5.5 5h13A1.5 1.5 0 0 1 20 6.5V19a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6.5Z", "M4 10h16", "M8.5 3.5v3", "M15.5 3.5v3"],
  user: ["M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z", "M4.5 20a7.5 7.5 0 0 1 15 0"],
  search: ["M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13Z", "M15.5 15.5 20 20"],
  gear: ["M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z", "M19.4 13.5a7.6 7.6 0 0 0 0-3l2-1.5-2-3.4-2.3 1a7.6 7.6 0 0 0-2.6-1.5L14 2.6h-4l-.5 2.5a7.6 7.6 0 0 0-2.6 1.5l-2.3-1-2 3.4 2 1.5a7.6 7.6 0 0 0 0 3l-2 1.5 2 3.4 2.3-1a7.6 7.6 0 0 0 2.6 1.5l.5 2.5h4l.5-2.5a7.6 7.6 0 0 0 2.6-1.5l2.3 1 2-3.4-2-1.5Z"],
  clip: ["M8 12.5 15.6 5a4 4 0 0 1 5.6 5.6l-9 9a6.4 6.4 0 0 1-9-9l8.6-8.6", "M8 12.5a2.8 2.8 0 0 0 4 4l7-7"],
  sliders: ["M4 7h10", "M18 7h2", "M16 4.8v4.4", "M4 17h2", "M10 17h10", "M8 14.8v4.4"],
  up: ["M12 19V5", "M6 11l6-6 6 6"],
  stop: ["M7.4 5h9.2a2.4 2.4 0 0 1 2.4 2.4v9.2a2.4 2.4 0 0 1-2.4 2.4H7.4A2.4 2.4 0 0 1 5 16.6V7.4A2.4 2.4 0 0 1 7.4 5Z"],
  chevD: ["M6 9l6 6 6-6"],
  chevR: ["M9 6l6 6-6 6"],
  chevL: ["M15 6l-6 6 6 6"],
  star: ["m12 3 2.7 5.7 6.3.8-4.6 4.3 1.2 6.2L12 17l-5.6 3 1.2-6.2L3 9.5l6.3-.8L12 3Z"],
  folder: ["M3.5 7A1.5 1.5 0 0 1 5 5.5h4l2 2.5h8A1.5 1.5 0 0 1 20.5 9.5V17A1.5 1.5 0 0 1 19 18.5H5A1.5 1.5 0 0 1 3.5 17V7Z"],
  building: ["M5 20.5V4.5A1 1 0 0 1 6 3.5h8a1 1 0 0 1 1 1v16", "M15 9.5h3a1 1 0 0 1 1 1v10", "M8.5 7.5h3", "M8.5 11h3", "M8.5 14.5h3", "M4 20.5h16"],
  file: ["M7 3h7l4 4v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z", "M14 3v4h4", "M9.5 12.5h5", "M9.5 16h5"],
  quote: ["M5 11.5A4.5 4.5 0 0 1 9.5 7v2A2.5 2.5 0 0 0 7 11.5h2.5v5H5v-5Z", "M13 11.5A4.5 4.5 0 0 1 17.5 7v2A2.5 2.5 0 0 0 15 11.5h2.5v5H13v-5Z"],
  spark: ["m12 3 1.9 5.6L19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.4L12 3Z", "M18.5 15.5l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7.7-2Z"],
  skill: ["M5.5 4h3A1.5 1.5 0 0 1 10 5.5v3A1.5 1.5 0 0 1 8.5 10h-3A1.5 1.5 0 0 1 4 8.5v-3A1.5 1.5 0 0 1 5.5 4Z", "M15.5 4h3A1.5 1.5 0 0 1 20 5.5v3a1.5 1.5 0 0 1-1.5 1.5h-3A1.5 1.5 0 0 1 14 8.5v-3A1.5 1.5 0 0 1 15.5 4Z", "M5.5 14h3a1.5 1.5 0 0 1 1.5 1.5v3A1.5 1.5 0 0 1 8.5 20h-3A1.5 1.5 0 0 1 4 18.5v-3A1.5 1.5 0 0 1 5.5 14Z", "M15.5 14h3a1.5 1.5 0 0 1 1.5 1.5v3a1.5 1.5 0 0 1-1.5 1.5h-3a1.5 1.5 0 0 1-1.5-1.5v-3a1.5 1.5 0 0 1 1.5-1.5Z"],
  shield: ["M12 3.5 5 6v5.3c0 4.4 3 7.6 7 9.2 4-1.6 7-4.8 7-9.2V6l-7-2.5Z", "m9.3 11.8 2 2 3.4-3.6"],
  clock: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z", "M12 7.5V12l3 2"],
  pin: ["M12 21s-6.5-5.4-6.5-10.2A6.5 6.5 0 0 1 12 4.3a6.5 6.5 0 0 1 6.5 6.5C18.5 15.6 12 21 12 21Z", "M12 12.8a2.3 2.3 0 1 0 0-4.6 2.3 2.3 0 0 0 0 4.6Z"],
  car: ["M5 16.5h14M6.5 16.5v1.8M17.5 16.5v1.8", "M4 16.5v-4l1.8-4.3A1.5 1.5 0 0 1 7.2 7h9.6a1.5 1.5 0 0 1 1.4.9L20 12.5v4", "M4.5 12.5h15", "M7.5 14.6h.01M16.5 14.6h.01"],
  bell: ["M12 4a5.5 5.5 0 0 1 5.5 5.5c0 3 .8 4.6 1.7 5.7H4.8c.9-1.1 1.7-2.7 1.7-5.7A5.5 5.5 0 0 1 12 4Z", "M10 18.7a2 2 0 0 0 4 0"],
  check: ["m5.5 12.5 4 4 9-9.5"],
  copy: ["M9 8h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2Z", "M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h2"],
  plus: ["M12 5v14", "M5 12h14"],
  minus: ["M5 12h14"],
  undo: ["M8 5 4 9l4 4", "M4 9h9.5a6 6 0 0 1 0 12H9"],
  redo: ["m16 5 4 4-4 4", "M20 9h-9.5a6 6 0 0 0 0 12H15"],
  bold: ["M7 4.5h5.6a3.6 3.6 0 0 1 0 7.2H7v-7.2Z", "M7 11.7h6.4a3.9 3.9 0 0 1 0 7.8H7v-7.8Z"],
  italic: ["M10.5 4.5h8", "M5.5 19.5h8", "M14.5 4.5 9.5 19.5"],
  under: ["M7 4.5V11a5 5 0 0 0 10 0V4.5", "M5.5 20.5h13"],
  ul: ["M9 6h11", "M9 12h11", "M9 18h11", "M4.5 6h.01", "M4.5 12h.01", "M4.5 18h.01"],
  ol: ["M10 6h10", "M10 12h10", "M10 18h10", "M4 5.2 5.5 4.5V8", "M4 11.5h3l-3 3.5h3", "M4 17.5c0-1 3-1 3 0s-3 1.5-3 2.5h3"],
  link: ["M10 14a4.2 4.2 0 0 0 6 0l3-3a4.24 4.24 0 0 0-6-6l-1.5 1.5", "M14 10a4.2 4.2 0 0 0-6 0l-3 3a4.24 4.24 0 0 0 6 6L12.5 17.5"],
  image: ["M4 6.5A1.5 1.5 0 0 1 5.5 5h13A1.5 1.5 0 0 1 20 6.5v11a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5v-11Z", "m5 17 5-5.5 3.5 4 2.5-2.5 3 4", "M9.5 10a1.3 1.3 0 1 0 0-2.6 1.3 1.3 0 0 0 0 2.6Z"],
  more: ["M6 12h.01", "M12 12h.01", "M18 12h.01"],
  sort: ["m8 8 4-4 4 4", "m8 16 4 4 4-4", "M12 4v16"],
  target: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z", "M12 16.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Z", "M12 13.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z"],
  arrowR: ["M4 12h15", "m13 6 6 6-6 6"],
  scale: ["M12 4v16", "M6 7h12", "M6 7 3.5 13a3 3 0 0 0 5 0L6 7Z", "M18 7l-2.5 6a3 3 0 0 0 5 0L18 7Z", "M8.5 20h7"],
  docPen: ["M14 4H6a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h6", "M14 4l4 4v3", "M14 4v4h4", "M19.5 12.5 21 14l-5.5 5.5-2 .5.5-2 5.5-5.5Z"],
  chatSearch: ["M11 18.5a7 7 0 1 0-6.8-8.6L3 21l3.6-1A7 7 0 0 0 11 18.5Z", "m14.5 9.5 3.5 3.5", "M18 8.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z"],
  chart: ["M4 20.5h16", "M7.5 20.5V13", "M12 20.5V6.5", "M16.5 20.5v-10"],
  yen: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z", "m9 7.5 3 4 3-4", "M12 11.5V16", "M9.5 13h5", "M9.5 15.2h5"],
  record: ["M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z"],
  pen: ["m14.5 4.5 5 5L8 21l-5.5 1L4 16.5 14.5 4.5Z", "m13 6 5 5"],
  refresh: ["M20 12a8 8 0 1 1-2.5-5.8", "M20 3.5V8h-4.5"],
  download: ["M12 4v11", "m7 10.5 5 5 5-5", "M5 19.5h14"],
  layers: ["m12 3.5 8.5 4.5L12 12.5 3.5 8 12 3.5Z", "m4.5 12.5 7.5 4 7.5-4", "m4.5 16.5 7.5 4 7.5-4"],
  users: ["M9.5 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z", "M3 19.5a6.5 6.5 0 0 1 13 0", "M16 4.6a3.5 3.5 0 0 1 0 6.3", "M17.5 13.6a6.5 6.5 0 0 1 3.5 5.9"],
  judge: ["M12 3v3", "M5 6h14", "M7 6l-2.2 5.2a2.6 2.6 0 0 0 4.4 0L7 6Z", "M17 6l-2.2 5.2a2.6 2.6 0 0 0 4.4 0L17 6Z", "M12 6v13", "M8.5 19h7"],
  trash: ["M4.5 6.5h15", "M8.5 6.5V5a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v1.5", "m6.5 6.5.9 12.6a1 1 0 0 0 1 .9h7.2a1 1 0 0 0 1-.9l.9-12.6", "M10 10.5v5.5", "M14 10.5v5.5"],
  warn: ["M12 4 2.8 19.5h18.4L12 4Z", "M12 10v4.2", "M12 16.8h.01"]
};
function w({
  name: e,
  size: n = 16,
  className: s,
  style: a,
  strokeWidth: i = 1.6,
  fill: l = false
}) {
  const r = sm[e] ?? sm.file;
  return t.jsx("svg", {
    width: n,
    height: n,
    viewBox: "0 0 24 24",
    fill: "none",
    className: s,
    style: a,
    stroke: "currentColor",
    strokeWidth: i,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    "aria-hidden": true,
    children: r.map((c, h) => l && (e === "star" || e === "quote") || e === "stop" ? t.jsx("path", {
      d: c,
      fill: "currentColor",
      stroke: "none"
    }, h) : t.jsx("path", {
      d: c
    }, h))
  });
}
function mt(e) {
  return (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, "");
}
const $d = [{
  id: "cn-ref-cloud",
  name: "channel 积分",
  desc: "登录后使用内置积分 · 无需填写 Key",
  group: "cn",
  envKey: "cn-ref_AI_SESSION_TOKEN",
  model: "glm-5.3-flash",
  models: ["glm-5.3-flash"]
}, {
  id: "zhipuai",
  name: "智谱 GLM",
  desc: "GLM 系列 · 中文法律场景表现好",
  group: "cn",
  envKey: "ZHIPU_API_KEY",
  model: "glm-4.7-flash",
  models: ["glm-4.7-flash", "glm-4.7", "glm-5.3-flash", "glm-5.3-flashx", "glm-5.3", "glm-5.2", "glm-5.1", "glm-5"]
}, {
  id: "zhipuai-coding-plan",
  name: "智谱 Coding Plan",
  desc: "Coding Plan 订阅专用端点 · GLM-5.3 系列走此通道",
  group: "cn",
  envKey: "ZHIPU_API_KEY",
  model: "glm-5.3-flash",
  models: ["glm-5.3-flash", "glm-5.3"]
}, {
  id: "deepseek",
  name: "DeepSeek",
  desc: "DeepSeek V4 系列 · 推理与长文书能力强",
  group: "cn",
  envKey: "DEEPSEEK_API_KEY",
  model: "deepseek-v4-flash",
  models: ["deepseek-v4-flash", "deepseek-v4-pro", "deepseek-flash", "deepseek-v4-flash-vision-exp"]
}, {
  id: "moonshotai-cn",
  name: "Kimi（月之暗面）",
  desc: "Kimi 系列 · 超长文本与卷宗阅读",
  group: "cn",
  envKey: "MOONSHOT_API_KEY",
  model: "kimi-k3",
  models: ["kimi-k3", "kimi-k2.7-code", "kimi-k2.7-code-highspeed", "kimi-k2.6"]
}, {
  id: "alibaba-cn",
  name: "通义千问 Qwen",
  desc: "Qwen 系列 · 阿里云百炼（中国站）",
  group: "cn",
  envKey: "DASHSCOPE_API_KEY",
  model: "qwen3.7-max",
  models: ["qwen3.7-max", "qwen3.8-max", "qwen3.8-flash", "qwen3.7-plus", "qwen3.7-flash", "qwen3.6-max-preview"]
}, {
  id: "volcengine",
  name: "火山方舟（豆包）",
  desc: "豆包系列 · 字节跳动",
  group: "cn",
  envKey: "ARK_API_KEY",
  model: "doubao-seed-2-1-pro-260628",
  models: ["doubao-seed-2-1-pro-260628", "doubao-seed-2-1-turbo-260628", "doubao-seed-2-0-pro-260215", "doubao-seed-2-0-code-preview-260215", "doubao-seed-2-0-lite-260428", "doubao-seed-2-0-mini-260428"]
}, {
  id: "minimax-cn",
  name: "MiniMax",
  desc: "MiniMax M 系列 · 长上下文",
  group: "cn",
  envKey: "MINIMAX_API_KEY",
  model: "MiniMax-M2.5",
  models: ["MiniMax-M2.5", "MiniMax-M3", "MiniMax-M2.7", "MiniMax-M2.5-highspeed", "MiniMax-M2.1", "MiniMax-M2"]
}, {
  id: "siliconflow-cn",
  name: "硅基流动",
  desc: "聚合推理 · DeepSeek/Qwen 开源模型",
  group: "cn",
  envKey: "SILICONFLOW_CN_API_KEY",
  model: "deepseek-ai/DeepSeek-V4-Flash",
  models: ["deepseek-ai/DeepSeek-V4-Flash", "deepseek-ai/DeepSeek-V4-Pro", "zai-org/GLM-5.2", "Qwen/Qwen3.6-35B-A3B", "Qwen/Qwen3.5-122B-A10B"]
}, {
  id: "stepfun",
  name: "阶跃星辰",
  desc: "Step 系列 · 多模态",
  group: "cn",
  envKey: "STEPFUN_API_KEY",
  model: "step-3.7-flash",
  models: ["step-3.7-flash", "step-3.5-flash", "step-2-16k", "step-1-32k"]
}, {
  id: "modelscope",
  name: "魔搭 ModelScope",
  desc: "开源模型社区 · 提供免费用量",
  group: "cn",
  envKey: "MODELSCOPE_API_KEY",
  model: "Qwen/Qwen3-235B-A22B-Instruct-2507",
  models: ["Qwen/Qwen3-235B-A22B-Instruct-2507", "Qwen/Qwen3-235B-A22B-Thinking-2507", "Qwen/Qwen3-Coder-30B-A3B-Instruct", "ZhipuAI/GLM-4.6", "ZhipuAI/GLM-4.5"]
}, {
  id: "anthropic",
  name: "Anthropic（Claude）",
  desc: "Claude 系列 · 长文书起草与推理",
  group: "global",
  envKey: "ANTHROPIC_API_KEY",
  model: "claude-sonnet-4-6",
  models: ["claude-sonnet-4-6", "claude-opus-5", "claude-sonnet-5", "claude-opus-4-8", "claude-opus-4-7", "claude-haiku-4-5"]
}, {
  id: "openai",
  name: "OpenAI（GPT）",
  desc: "GPT 系列 · 通用能力标杆",
  group: "global",
  envKey: "OPENAI_API_KEY",
  model: "gpt-5.6",
  models: ["gpt-5.6", "gpt-5.6-sol", "gpt-5.6-luna", "gpt-5.6-terra", "gpt-5.5-pro", "gpt-5.5", "gpt-5.4", "gpt-5.4-mini", "gpt-5.3-chat-latest", "gpt-5.3-codex"]
}, {
  id: "google",
  name: "Google（Gemini）",
  desc: "Gemini 系列 · 超长上下文与多模态",
  group: "global",
  envKey: "GEMINI_API_KEY",
  model: "gemini-3.5-flash",
  models: ["gemini-3.5-flash", "gemini-3.8-flash", "gemini-3.7-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-3.1-pro-preview", "gemini-3.1-flash-lite"]
}, {
  id: "xai",
  name: "xAI（Grok）",
  desc: "Grok 系列",
  group: "global",
  envKey: "XAI_API_KEY",
  model: "grok-4.6",
  models: ["grok-4.6", "grok-4.5", "grok-4.3", "grok-4.20-0309-reasoning"]
}, {
  id: "openrouter",
  name: "OpenRouter",
  desc: "聚合网关 · 一个 Key 调数百款模型",
  group: "global",
  envKey: "OPENROUTER_API_KEY",
  models: ["z-ai/glm-5.3-flashx", "deepseek/deepseek-v4.1-flash", "~openai/gpt-terra-latest", "qwen/qwen3.7-max"]
}, {
  id: "groq",
  name: "Groq",
  desc: "超低延迟推理",
  group: "global",
  envKey: "GROQ_API_KEY",
  model: "llama-3.3-70b-versatile",
  models: ["llama-3.3-70b-versatile", "llama-3.1-8b-instant", "openai/gpt-oss-120b", "openai/gpt-oss-20b", "qwen/qwen3.8-27b", "groq/compound-mini"]
}, {
  id: "mistral",
  name: "Mistral",
  desc: "Mistral 系列 · 欧洲主流",
  group: "global",
  envKey: "MISTRAL_API_KEY",
  model: "mistral-small-latest",
  models: ["mistral-medium-latest", "mistral-small-latest", "mistral-medium-2604", "mistral-small-2603", "devstral-2512"]
}, {
  id: "togetherai",
  name: "Together AI",
  desc: "开源模型托管",
  group: "global",
  envKey: "TOGETHER_API_KEY",
  models: ["deepseek-ai/DeepSeek-V4.1-Flash", "zai-org/GLM-5.3", "zai-org/GLM-5.3-Flash", "moonshotai/Kimi-K3", "MiniMaxAI/MiniMax-M3", "Qwen/Qwen3.7-Max", "deepseek-ai/DeepSeek-V4-Pro"]
}, {
  id: "perplexity",
  name: "Perplexity",
  desc: "Sonar 系列 · 联网检索问答",
  group: "global",
  envKey: "PERPLEXITY_API_KEY",
  model: "sonar-pro",
  models: ["sonar-pro", "sonar-reasoning-pro", "sonar"]
}, {
  id: "fireworks-ai",
  name: "Fireworks AI",
  desc: "高性能开源模型推理",
  group: "global",
  envKey: "FIREWORKS_API_KEY",
  models: ["accounts/fireworks/routers/glm-fast-latest", "accounts/fireworks/models/glm-5p3", "accounts/fireworks/routers/deepseek-flash-latest", "accounts/fireworks/models/deepseek-v4p1-flash", "accounts/fireworks/models/qwen3p8-2p4t-a95b"]
}, {
  id: "cerebras",
  name: "Cerebras",
  desc: "晶圆级加速推理",
  group: "global",
  envKey: "CEREBRAS_API_KEY",
  model: "gpt-oss-120b",
  models: ["gpt-oss-120b", "qwen-3.8-27b"]
}, {
  id: "cohere",
  name: "Cohere",
  desc: "Command 系列 · 企业检索",
  group: "global",
  envKey: "COHERE_API_KEY",
  model: "command-a-plus-05-2026",
  models: ["command-a-plus-05-2026", "command-a-reasoning-08-2025", "command-a-03-2025", "command-r-plus-08-2024", "command-r7b-12-2024", "north-mini-code-1-0"]
}, {
  id: "nvidia",
  name: "NVIDIA NIM",
  desc: "NVIDIA 托管开源模型",
  group: "global",
  envKey: "NVIDIA_API_KEY",
  models: ["z-ai/glm-5.3", "deepseek-ai/deepseek-v4-pro-0813", "moonshotai/kimi-k3", "nvidia/nemotron-3.5-lightning-30b-a3b"]
}, {
  id: "huggingface",
  name: "Hugging Face",
  desc: "HF Inference · 开源模型",
  group: "global",
  envKey: "HF_TOKEN",
  models: ["deepseek-ai/DeepSeek-V4.1-Flash", "zai-org/GLM-5.3", "moonshotai/Kimi-K3", "Qwen/Qwen3.8-27B"]
}, {
  id: "lmstudio",
  name: "LM Studio",
  desc: "本机 127.0.0.1:1234 · 数据不出本机",
  group: "local",
  envKey: "LMSTUDIO_API_KEY",
  compatBaseURL: "http://127.0.0.1:1234/v1",
  models: ["openai/gpt-oss-20b", "qwen/qwen3-30b-a3b-2507", "qwen/qwen3-coder-30b"]
}, {
  id: "ollama",
  name: "Ollama",
  desc: "本机 127.0.0.1:11434 · 数据不出本机",
  group: "local",
  compatBaseURL: "http://127.0.0.1:11434/v1"
}];
function ci(e) {
  return $d.find(n => n.id === e);
}
function qj(e) {
  var i, l;
  const n = (i = e.customs) == null ? void 0 : i.find(r => r.id === e.active),
    s = ci(e.active);
  let a = (s == null ? void 0 : s.group) === "local";
  if (n) try {
    const r = new URL(n.baseUrl);
    a = ["http:", "https:"].includes(r.protocol) && (r.hostname === "localhost" || r.hostname === "[::1]" || /^127(?:\.\d{1,3}){3}$/.test(r.hostname));
  } catch {
    return {
      location: "unknown",
      providerName: n.name,
      model: ""
    };
  }
  return {
    location: n || s ? a ? "local" : "cloud" : "unknown",
    providerName: (n == null ? void 0 : n.name) ?? (s == null ? void 0 : s.name) ?? "",
    model: ((l = e.models) == null ? void 0 : l[e.active]) ?? (n == null ? void 0 : n.model) ?? (s == null ? void 0 : s.model) ?? ""
  };
}
let Ad = {
  location: "unknown",
  providerName: "",
  model: ""
};
const ol = new Set();
let lm = 0;
async function xl() {
  const e = ++lm,
    n = window.cn-ref;
  if (!n) return;
  let s;
  try {
    const a = await n.invoke("settings:provider:added:list");
    s = qj(a);
  } catch {
    s = {
      location: "unknown",
      providerName: "",
      model: ""
    };
  }
  e === lm && JSON.stringify(Ad) !== JSON.stringify(s) && (Ad = s, ol.forEach(a => a()));
}
const rm = () => {
  xl();
};
function Vj(e) {
  return ol.size === 0 && (window.addEventListener("focus", rm), xl()), ol.add(e), () => {
    ol.delete(e), ol.size === 0 && window.removeEventListener("focus", rm);
  };
}
function Yj() {
  return o.useSyncExternalStore(Vj, () => Ad);
}
function Nm({
  kind: e,
  icon: n,
  label: s,
  detail: a
}) {
  const i = o.useId();
  return t.jsxs("span", {
    className: `page-header-badge is-${e}`,
    tabIndex: 0,
    "aria-describedby": i,
    children: [t.jsx(w, {
      name: n,
      size: 16,
      strokeWidth: 1.8
    }), t.jsx("span", {
      children: s
    }), t.jsx("span", {
      className: "page-header-tooltip",
      id: i,
      role: "tooltip",
      children: a
    })]
  });
}
function Os({
  title: e,
  description: n,
  ai: s = false,
  actions: a,
  children: i,
  className: l = "",
  reserveVisualSpace: r = false
}) {
  const c = Yj(),
    h = o.useRef(null),
    v = o.useRef(false),
    E = o.useCallback(() => {
      var H, G;
      const S = h.current,
        N = S == null ? void 0 : S.querySelector(".page-header-frame"),
        M = S == null ? void 0 : S.closest("main.page");
      if (!S || !N || !M || !S.getClientRects().length) return;
      const $ = document.querySelector(".titlebar-drag");
      if (S.closest(".pg-detail")) {
        $ == null || $.style.removeProperty("height");
        return;
      }
      delete S.dataset.globalAnchor, S.style.removeProperty("height");
      const m = S.getBoundingClientRect();
      if (!m.width) return;
      const g = M.getBoundingClientRect(),
        f = getComputedStyle(S),
        x = Number.parseFloat(f.getPropertyValue("--page-header-inset"));
      S.style.setProperty("--page-header-frame-width", `${Math.max(0, g.width - x * 2)}px`), S.dataset.globalAnchor = "true";
      const D = S.querySelector(".page-header-title-row").getBoundingClientRect().height,
        W = document.querySelector(".sidebar .brand-wordmark"),
        X = W == null ? void 0 : W.getBoundingClientRect(),
        ne = ((H = W == null ? void 0 : W.closest(".sidebar")) == null ? void 0 : H.scrollTop) ?? 0,
        re = X != null && X.height ? X.top + ne + X.height / 2 - D / 2 : g.top + Number.parseFloat(f.getPropertyValue("--page-header-top")),
        de = S.querySelector(".page-header-actions");
      let ye = D;
      if (de) {
        const Q = getComputedStyle(de),
          fe = de.getBoundingClientRect().height - Number.parseFloat(Q.paddingTop) - Number.parseFloat(Q.paddingBottom);
        ye = Math.max(0, (D - fe) / 2), S.style.setProperty("--page-header-actions-top", `${ye}px`);
      }
      const ce = S.querySelector(".page-header-badges").getBoundingClientRect().height,
        Te = re + Math.min(ye, (D - ce) / 2);
      $ && ($.style.height = `${Math.max(0, Math.min(34, Te))}px`);
      let K = g.right - x;
      const he = (G = document.querySelector(".window-controls")) == null ? void 0 : G.getBoundingClientRect();
      he != null && he.width && re < he.bottom && re + D > he.top && (K = Math.min(K, he.left - 16));
      let P = 0;
      for (let Q = S.parentElement; Q && (P += Q.scrollTop, Q !== M); Q = Q.parentElement);
      S.style.setProperty("--page-header-frame-left", `${g.left + x - m.left}px`), S.style.setProperty("--page-header-frame-top", `${re - P - m.top}px`), S.style.setProperty("--page-header-frame-width", `${Math.max(0, K - g.left - x)}px`), S.dataset.globalAnchor = "true";
      const U = r ? Math.max(m.height, re - P - m.top + N.getBoundingClientRect().height) : m.height;
      S.style.height = `${U}px`;
    }, [r]);
  o.useLayoutEffect(() => {
    var N;
    const S = !!((N = h.current) != null && N.getClientRects().length);
    S && !v.current && E(), v.current = S;
  }), o.useLayoutEffect(() => {
    const S = h.current,
      N = S == null ? void 0 : S.querySelector(".page-header-frame"),
      M = S == null ? void 0 : S.closest("main.page");
    if (!S || !N || !M) return;
    const $ = new ResizeObserver(E);
    $.observe(S), $.observe(N), $.observe(M);
    const m = document.querySelector(".sidebar .brand-wordmark");
    m && $.observe(m);
    const g = document.querySelector(".window-controls");
    return g && $.observe(g), window.addEventListener("resize", E), () => {
      $.disconnect(), window.removeEventListener("resize", E);
    };
  }, [E]);
  const j = c.location === "local" ? "本地 AI" : c.location === "cloud" ? "云端 AI" : "AI 待确认",
    p = c.location === "unknown" ? "尚未读取到当前 AI 配置，可在设置中查看或选择模型。" : `当前使用${c.providerName}${c.model ? ` · ${c.model}` : ""}。${c.location === "local" ? "AI 请求发送至配置的本机模型接口。" : "使用 AI 功能时按需调用云端模型，相关处理内容会发送至模型服务。"}`;
  return t.jsx("header", {
    ref: h,
    className: `page-header page-title ${l}`.trim(),
    children: t.jsxs("div", {
      className: "page-header-frame",
      children: [t.jsxs("div", {
        className: "page-header-copy",
        children: [t.jsxs("div", {
          className: "page-header-title-row",
          children: [t.jsx("h1", {
            children: e
          }), t.jsxs("div", {
            className: "page-header-badges",
            "aria-label": "数据存储与 AI 处理方式",
            children: [t.jsx(Nm, {
              kind: "storage",
              icon: "drive",
              label: "数据存储于本地",
              detail: "此页面的工作数据与配置保存在本机。AI 或外部服务按功能需要调用，处理位置另行标明。"
            }), s && t.jsx(Nm, {
              kind: c.location === "local" ? "local-ai" : c.location === "cloud" ? "cloud-ai" : "unknown-ai",
              icon: c.location === "local" ? "chip" : "cloud",
              label: j,
              detail: p
            })]
          })]
        }), n && t.jsx("p", {
          className: "page-header-description",
          children: n
        }), i]
      }), a && t.jsx("div", {
        className: "page-header-actions",
        children: a
      })]
    })
  });
}
const ck = [{
  key: "current",
  label: "现行 + 未标注"
}, {
  key: "effective",
  label: "仅现行有效"
}, {
  key: "not_yet_effective",
  label: "待生效"
}, {
  key: "amended",
  label: "已修改"
}, {
  key: "repealed",
  label: "已废止"
}, {
  key: "unknown",
  label: "未标注"
}, {
  key: "all",
  label: "全部"
}];
const Sr = {
  effective: "现行有效",
  not_yet_effective: "待生效",
  amended: "已修改",
  repealed: "已废止",
  unknown: "官方未标注"
};
const ev = "channel.legal-reader.font-size";
const tv = [16, 18, 20, 22, 24];
function dk() {
  try {
    const e = Number(window.localStorage.getItem(ev));
    return tv.includes(e) ? e : 18;
  } catch {
    return 18;
  }
}
function oi(e) {
  return e ? e >= 1024 ** 3 ? `${(e / 1024 ** 3).toFixed(2)} GB` : e >= 1024 * 1024 ? `${(e / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(e / 1024)} KB` : "";
}
function uk(e) {
  const n = e.trim().split(/[\s,，。；;、/|]+/u).map(s => s.trim()).filter(Boolean);
  return [...new Set(n.length ? n : [e.trim()])].sort((s, a) => a.length - s.length);
}
function nv(e, n) {
  const s = e.toLocaleLowerCase(),
    a = [];
  for (const i of uk(n)) {
    const l = i.toLocaleLowerCase();
    let r = 0;
    for (; l && r < s.length;) {
      const c = s.indexOf(l, r);
      if (c < 0) break;
      const h = c + l.length;
      a.some(v => c < v.end && h > v.start) || a.push({
        start: c,
        end: h
      }), r = h;
    }
  }
  return a.sort((i, l) => i.start - l.start);
}
function sv({
  text: e,
  query: n,
  detail: s = false
}) {
  const a = nv(e, n);
  if (!a.length) return t.jsx(t.Fragment, {
    children: e
  });
  const i = [];
  let l = 0;
  for (const r of a) r.start > l && i.push(e.slice(l, r.start)), i.push(t.jsx("mark", {
    className: s ? "legal-reader-match" : void 0,
    children: e.slice(r.start, r.end)
  }, `${r.start}-${r.end}`)), l = r.end;
  return l < e.length && i.push(e.slice(l)), t.jsx(t.Fragment, {
    children: i
  });
}
function Bm({
  text: e,
  query: n
}) {
  return t.jsx(sv, {
    text: e,
    query: n
  });
}
function hk(e, n) {
  return nv(e, n).length;
}
function Cr({
  text: e,
  query: n
}) {
  return t.jsx(sv, {
    text: e,
    query: n,
    detail: true
  });
}
function mk() {
  var ot, gt;
  const [e, n] = o.useState({
      available: false,
      updatePhase: "idle"
    }),
    [s, a] = o.useState(false),
    [i, l] = o.useState(false),
    r = o.useRef(false),
    [c, h] = o.useState([]),
    [v, E] = o.useState(""),
    [j, p] = o.useState("current"),
    [S, N] = o.useState(""),
    [M, $] = o.useState(""),
    [m, g] = o.useState([]),
    [f, x] = o.useState(0),
    [k, D] = o.useState(1),
    [W, X] = o.useState(false),
    [ne, re] = o.useState(""),
    [de, ye] = o.useState(""),
    [ce, Te] = o.useState(null),
    [K, he] = o.useState(false),
    [P, U] = o.useState(dk),
    [H, G] = o.useState(""),
    [Q, fe] = o.useState(0),
    R = o.useRef(null),
    ie = o.useRef(null),
    Ce = o.useRef(null),
    ve = 20;
  o.useEffect(() => {
    const L = window.cn-ref;
    if (!L) {
      a(true), re("请在 channel 客户端中下载法规库。");
      return;
    }
    let Se = false;
    L.invoke("laws:status").then(async Fe => {
      if (Se) return;
      const Qe = Fe;
      if (n(Qe), a(true), !Qe.available && ["idle", "current"].includes(Qe.updatePhase)) {
        n({
          ...Qe,
          updatePhase: "checking"
        });
        const De = await L.invoke("laws:update:check");
        Se || n(De);
      }
    }).catch(Fe => {
      Se || (a(true), re(mt(Fe)));
    });
    const st = L.on("laws:event", Fe => {
      Se || n(Fe);
    });
    return () => {
      Se = true, st();
    };
  }, []), o.useEffect(() => {
    if (!e.available || !window.cn-ref) return;
    let L = false;
    return window.cn-ref.invoke("laws:facets").then(Se => {
      L || h((Se == null ? void 0 : Se.categories) || []);
    }).catch(Se => {
      L || re(mt(Se));
    }), () => {
      L = true;
    };
  }, [e.available, e.dataVersion]);
  const Oe = o.useCallback(async () => {
    if (!(!e.available || !window.cn-ref)) {
      X(true), re("");
      try {
        const L = await window.cn-ref.invoke("laws:search", {
          query: v,
          statuses: j === "all" ? [] : j === "current" ? ["effective", "unknown"] : [j],
          catalogGroup: S || void 0,
          authority: M.trim() || void 0,
          page: k,
          pageSize: ve
        });
        g(L.items || []), x(L.total || 0);
      } catch (L) {
        g([]), x(0), re(mt(L));
      } finally {
        X(false);
      }
    }
  }, [M, S, k, v, j, e.available, e.dataVersion]);
  o.useEffect(() => {
    const L = window.setTimeout(() => void Oe(), v ? 260 : 0);
    return () => window.clearTimeout(L);
  }, [Oe, v]), o.useEffect(() => {
    D(1);
  }, [v, j, S, M]), o.useEffect(() => {
    try {
      window.localStorage.setItem(ev, String(P));
    } catch {}
  }, [P]);
  const Je = o.useCallback(async L => {
      if (window.cn-ref) {
        ye(L), G(""), fe(0), he(true);
        try {
          Te(await window.cn-ref.invoke("laws:get", {
            id: L
          }));
        } catch (Se) {
          re(mt(Se));
        } finally {
          he(false);
        }
      }
    }, []),
    q = Math.max(1, Math.ceil(f / ve)),
    me = !!(v.trim() || j !== "current" || S || M.trim()),
    _e = o.useMemo(() => {
      if (!ce || !H.trim()) return 0;
      const L = [ce.preamble || "", ...ce.articles.flatMap(Se => [Se.context.join("　"), Se.articleNo || "", Se.content])].join(`
`);
      return hk(L, H);
    }, [ce, H]);
  o.useEffect(() => {
    fe(0);
  }, [ce == null ? void 0 : ce.id, H]), o.useEffect(() => {
    var st;
    const L = (st = R.current) == null ? void 0 : st.querySelectorAll(".legal-reader-match");
    if (!(L != null && L.length) || !H.trim()) return;
    L.forEach(Fe => Fe.classList.remove("is-current"));
    const Se = L[Math.min(Q, L.length - 1)];
    Se == null || Se.classList.add("is-current"), Se == null || Se.scrollIntoView({
      block: "center",
      behavior: "smooth"
    });
  }, [Q, ce == null ? void 0 : ce.id, _e, H]), o.useEffect(() => {
    if (!ce) return;
    const L = Se => {
      var st, Fe, Qe;
      (Se.ctrlKey || Se.metaKey) && Se.key.toLocaleLowerCase() === "f" ? (Se.preventDefault(), (st = ie.current) == null || st.focus(), (Fe = ie.current) == null || Fe.select()) : Se.key === "Escape" && document.activeElement === ie.current && (G(""), (Qe = ie.current) == null || Qe.blur());
    };
    return window.addEventListener("keydown", L), () => window.removeEventListener("keydown", L);
  }, [ce]), o.useEffect(() => {
    const L = Se => {
      const st = Ce.current;
      st != null && st.open && !st.contains(Se.target) && st.removeAttribute("open");
    };
    return document.addEventListener("pointerdown", L), () => document.removeEventListener("pointerdown", L);
  }, []);
  const qe = o.useMemo(() => e.updatePhase === "available" ? `发现 ${e.latestVersion} · ${oi(e.updateBytes)}` : e.updatePhase === "downloading" ? `正在下载法规更新 ${e.updatePercent ?? 0}%` : e.updatePhase === "installing" ? "正在安全安装" : e.updatePhase === "checking" ? "正在检查更新" : e.updatePhase === "error" ? e.error || "更新检查失败" : `法规库 ${e.dataVersion} · ${e.documentCount || 0} 份`, [e]),
    xt = o.useMemo(() => e.updatePhase === "available" ? "点击下载并安全安装" : e.updatePhase === "downloading" ? `${oi(e.updateDownloadedBytes) || "0 KB"} / ${oi(e.updateBytes) || "未知大小"}` : e.updatePhase === "installing" ? "正在校验并原子替换，请保持应用开启" : e.updatePhase === "checking" ? "正在连接更新服务" : e.updatePhase === "error" ? "点击重新检查" : "点击检查最新版本", [e]),
    rt = async () => {
      if (!(!window.cn-ref || r.current || ["checking", "downloading", "installing"].includes(e.updatePhase))) {
        r.current = true, l(true), re("");
        try {
          let L = e;
          L.updatePhase !== "available" && (L = await window.cn-ref.invoke("laws:update:check"), n(L)), (!e.available || e.updatePhase === "available") && L.updatePhase === "available" ? n(await window.cn-ref.invoke("laws:update:install")) : !L.available && L.updatePhase === "current" && re("暂时没有可下载的法规库，请稍后重试。");
        } catch (L) {
          re(mt(L));
        } finally {
          r.current = false, l(false);
        }
      }
    },
    Ke = !s || i || ["checking", "downloading", "installing"].includes(e.updatePhase),
    ct = s ? e.updatePhase === "downloading" ? "正在下载法规库" : e.updatePhase === "installing" ? "正在安装法规库" : "下载本地法规库" : "正在读取法规库状态",
    pt = s ? e.updatePhase === "checking" ? "正在获取下载信息…" : e.updatePhase === "downloading" ? `正在下载 ${e.updatePercent ?? 0}%` : e.updatePhase === "installing" ? "正在安装…" : i ? "正在准备下载…" : e.updatePhase === "error" || ne ? "重试下载" : "下载并启用法规库" : "正在读取…",
    wt = () => {
      E(""), p("current"), N(""), $("");
    },
    Ve = L => {
      _e && fe(Se => (Se + L + _e) % _e);
    };
  return t.jsxs("div", {
    className: "pg-legal-data",
    children: [t.jsx(Os, {
      title: "法律法规",
      className: "legal-data-head",
      reserveVisualSpace: true,
      description: t.jsxs(t.Fragment, {
        children: [t.jsx("span", {
          title: e.sourceName || void 0,
          children: "channel 本地法规库"
        }), e.sourceDatasetCount && e.sourceDatasetCount > 1 ? ` · ${e.sourceDatasetCount} 个官方数据集` : ""]
      }),
      actions: e.available && t.jsxs("button", {
        type: "button",
        className: `legal-version-card is-${e.updatePhase}`,
        onClick: () => void rt(),
        disabled: Ke,
        children: [t.jsx("span", {
          children: t.jsx(w, {
            name: e.updatePhase === "available" ? "download" : "refresh",
            size: 16
          })
        }), t.jsxs("div", {
          children: [t.jsx("strong", {
            children: qe
          }), t.jsx("small", {
            children: xt
          }), e.updatePhase === "downloading" && t.jsx("i", {
            className: "legal-version-progress",
            "aria-label": `下载进度 ${e.updatePercent ?? 0}%`,
            children: t.jsx("b", {
              style: {
                width: `${e.updatePercent ?? 0}%`
              }
            })
          })]
        })]
      }),
      children: !!((ot = e.sourceCoverage) != null && ot.length) && t.jsxs("details", {
        className: "legal-coverage",
        children: [t.jsx("summary", {
          children: "查看数据覆盖范围"
        }), t.jsxs("div", {
          className: "legal-coverage-panel",
          children: [t.jsxs("header", {
            children: [t.jsx("strong", {
              children: "当前已安装法规库"
            }), t.jsxs("span", {
              children: ["共 ", ((gt = e.documentCount) == null ? void 0 : gt.toLocaleString("zh-CN")) || 0, " 份 · 数据版本 ", e.dataVersion || "未标注"]
            })]
          }), t.jsx("div", {
            className: "legal-coverage-list",
            children: e.sourceCoverage.map((L, Se) => {
              const st = L.included.map(Fe => Fe.label);
              return t.jsxs("section", {
                children: [t.jsxs("div", {
                  children: [t.jsx("strong", {
                    children: st.join("、") || L.dataset || `数据集 ${Se + 1}`
                  }), t.jsxs("span", {
                    children: [L.catalogCount.toLocaleString("zh-CN"), " 份"]
                  })]
                }), L.coverageCaveat && t.jsxs("p", {
                  children: [t.jsx(w, {
                    name: "info",
                    size: 13
                  }), L.coverageCaveat]
                }), L.validityCaveat && t.jsxs("p", {
                  children: [t.jsx(w, {
                    name: "warn",
                    size: 13
                  }), L.validityCaveat]
                })]
              }, `${L.dataset}-${Se}`);
            })
          }), t.jsx("footer", {
            children: "覆盖范围随法规库版本更新；检索与引用以当前已安装版本为准。"
          })]
        })]
      })
    }), e.available ? t.jsxs(t.Fragment, {
      children: [t.jsxs("section", {
        className: "legal-search-panel",
        children: [t.jsxs("div", {
          className: "legal-search-box",
          children: [t.jsx(w, {
            name: "search",
            size: 18
          }), t.jsx("input", {
            value: v,
            onChange: L => E(L.target.value),
            placeholder: "搜索法规名称、法条内容，例如：劳动合同 经济补偿",
            autoFocus: true
          }), v && t.jsx("button", {
            type: "button",
            onClick: () => E(""),
            "aria-label": "清空搜索",
            children: "×"
          })]
        }), t.jsxs("div", {
          className: "legal-filters",
          children: [t.jsx("div", {
            className: "legal-status-tabs",
            children: ck.map(L => t.jsx("button", {
              type: "button",
              "aria-pressed": j === L.key,
              className: j === L.key ? "active" : "",
              onClick: () => p(L.key),
              children: L.label
            }, L.key))
          }), t.jsxs("label", {
            children: [t.jsx("span", {
              children: "文种"
            }), t.jsxs("select", {
              value: S,
              onChange: L => N(L.target.value),
              children: [t.jsx("option", {
                value: "",
                children: "全部文种"
              }), c.map(L => t.jsxs("option", {
                value: L.key,
                children: [L.label, "（", L.count, "）"]
              }, L.key))]
            })]
          }), t.jsxs("label", {
            children: [t.jsx("span", {
              children: "地区 / 制定机关"
            }), t.jsx("input", {
              value: M,
              onChange: L => $(L.target.value),
              placeholder: "例如：深圳市、广东省人大"
            })]
          })]
        })]
      }), ne && t.jsxs("div", {
        className: "legal-data-error",
        children: [t.jsx(w, {
          name: "warn",
          size: 15
        }), ne]
      }), t.jsxs("div", {
        className: `legal-data-workspace${ce ? " with-detail" : ""}`,
        children: [t.jsxs("section", {
          className: `legal-result-column${W ? " is-loading" : ""}`,
          "aria-busy": W,
          children: [t.jsx("span", {
            className: "legal-result-progress",
            "aria-hidden": true
          }), t.jsxs("div", {
            className: "legal-result-summary",
            children: [t.jsxs("div", {
              children: [t.jsx("strong", {
                children: W ? "检索中" : f.toLocaleString("zh-CN")
              }), t.jsx("span", {
                children: W ? "请稍候…" : "份法规"
              }), j === "current" && t.jsx("em", {
                children: "含官方未统一标注效力的规章，引用前请核验"
              }), !["current", "effective"].includes(j) && t.jsx("em", {
                children: "包含非默认现行依据，请核对适用时间"
              })]
            }), me && t.jsx("button", {
              type: "button",
              onClick: wt,
              children: "重置筛选"
            })]
          }), !W && m.length === 0 ? t.jsxs("div", {
            className: "legal-empty",
            children: [t.jsx("span", {
              className: "legal-empty-icon",
              children: t.jsx(w, {
                name: "search",
                size: 24
              })
            }), t.jsx("strong", {
              children: "没有找到匹配法规"
            }), t.jsx("span", {
              children: "尝试缩短关键词，或调整效力状态和文种。"
            }), me && t.jsx("button", {
              type: "button",
              onClick: wt,
              children: "清除全部筛选"
            })]
          }) : t.jsx("div", {
            className: "legal-result-list",
            children: m.map(L => t.jsxs("button", {
              type: "button",
              className: `legal-result-card${de === L.id ? " active" : ""}`,
              onClick: () => void Je(L.id),
              children: [t.jsxs("div", {
                className: "legal-result-title",
                children: [t.jsx("strong", {
                  children: t.jsx(Bm, {
                    text: L.title,
                    query: v
                  })
                }), t.jsx("span", {
                  className: `legal-status s-${L.status}`,
                  children: Sr[L.status]
                })]
              }), t.jsxs("div", {
                className: "legal-result-meta",
                children: [t.jsx("span", {
                  children: L.category || "法律文件"
                }), L.documentNumber && t.jsxs(t.Fragment, {
                  children: [t.jsx("i", {}), t.jsx("span", {
                    children: L.documentNumber
                  })]
                }), L.issuingAuthority && t.jsxs(t.Fragment, {
                  children: [t.jsx("i", {}), t.jsx("span", {
                    children: L.issuingAuthority
                  })]
                }), L.effectiveDate && t.jsxs(t.Fragment, {
                  children: [t.jsx("i", {}), t.jsxs("span", {
                    children: [L.effectiveDate, " 生效"]
                  })]
                })]
              }), L.snippet && t.jsxs("p", {
                children: [L.articleNo && t.jsxs("b", {
                  children: [L.articleNo, "　"]
                }), t.jsx(Bm, {
                  text: L.snippet,
                  query: v
                })]
              }), t.jsxs("footer", {
                children: [t.jsx("span", {
                  children: L.contentAvailability === "metadata_only" ? "仅目录元数据" : L.contentAvailability === "ocr_text" ? "OCR 文本待核验" : L.articleCount ? `${L.articleCount} 条` : "全文文件"
                }), t.jsxs("span", {
                  children: [L.contentAvailability === "metadata_only" ? "查看目录信息" : "查看全文", t.jsx(w, {
                    name: "arrowR",
                    size: 13
                  })]
                })]
              })]
            }, L.id))
          }), q > 1 && t.jsxs("div", {
            className: "legal-pagination",
            children: [t.jsx("button", {
              disabled: k <= 1,
              onClick: () => D(L => L - 1),
              children: "上一页"
            }), t.jsxs("span", {
              children: [k, " / ", q]
            }), t.jsx("button", {
              disabled: k >= q,
              onClick: () => D(L => L + 1),
              children: "下一页"
            })]
          })]
        }), ce && t.jsxs("aside", {
          ref: R,
          className: "legal-detail-panel",
          style: {
            "--legal-reader-font-size": `${P}px`
          },
          children: [t.jsxs("header", {
            children: [t.jsx("button", {
              type: "button",
              className: "legal-detail-close",
              onClick: () => {
                Te(null), ye("");
              },
              "aria-label": "关闭详情",
              children: "×"
            }), t.jsxs("div", {
              className: "legal-detail-title-row",
              children: [t.jsx("span", {
                className: `legal-status s-${ce.status}`,
                children: Sr[ce.status]
              }), t.jsx("h2", {
                children: ce.title
              })]
            }), t.jsxs("div", {
              className: "legal-detail-info-row",
              children: [t.jsxs("div", {
                className: "legal-detail-meta",
                children: [ce.documentNumber && t.jsxs("span", {
                  children: [t.jsx("b", {
                    children: "文号"
                  }), ce.documentNumber]
                }), ce.issuingAuthority && t.jsxs("span", {
                  children: [t.jsx("b", {
                    children: "制定机关"
                  }), ce.issuingAuthority]
                }), ce.publicationDate && t.jsxs("span", {
                  children: [t.jsx("b", {
                    children: "公布日期"
                  }), ce.publicationDate]
                }), ce.effectiveDate && t.jsxs("span", {
                  children: [t.jsx("b", {
                    children: "施行日期"
                  }), ce.effectiveDate]
                })]
              }), t.jsxs("button", {
                type: "button",
                className: "legal-source-button",
                onClick: () => {
                  var L;
                  return void ((L = window.cn-ref) == null ? void 0 : L.invoke("laws:openSource", {
                    id: ce.id
                  }));
                },
                children: [t.jsx(w, {
                  name: "link",
                  size: 13
                }), "官方来源"]
              })]
            })]
          }), t.jsxs("div", {
            className: "legal-reader-toolbar",
            children: [t.jsxs("details", {
              ref: Ce,
              className: "legal-reader-font-menu",
              children: [t.jsxs("summary", {
                "aria-label": `正文字号 ${P} 像素`,
                children: [t.jsx("span", {
                  className: "legal-reader-font-glyph",
                  children: "Aa"
                }), t.jsx("span", {
                  className: "legal-reader-font-value",
                  children: P
                }), t.jsx(w, {
                  name: "chevD",
                  size: 12
                })]
              }), t.jsxs("div", {
                className: "legal-reader-font-popover",
                children: [t.jsxs("header", {
                  children: [t.jsx("strong", {
                    children: "正文字号"
                  }), t.jsxs("span", {
                    children: [P, "px"]
                  })]
                }), t.jsx("div", {
                  children: tv.map(L => t.jsx("button", {
                    type: "button",
                    className: P === L ? "active" : "",
                    "aria-pressed": P === L,
                    onClick: () => {
                      var Se;
                      U(L), (Se = Ce.current) == null || Se.removeAttribute("open");
                    },
                    children: L
                  }, L))
                })]
              })]
            }), t.jsxs("div", {
              className: `legal-reader-search${H ? " has-query" : ""}`,
              children: [t.jsx(w, {
                name: "search",
                size: 15
              }), t.jsx("input", {
                ref: ie,
                value: H,
                onChange: L => G(L.target.value),
                onKeyDown: L => {
                  L.key === "Enter" && (L.preventDefault(), Ve(L.shiftKey ? -1 : 1));
                },
                placeholder: "在正文中搜索（Ctrl+F）",
                "aria-label": "在法规正文中搜索"
              }), H && t.jsxs("span", {
                className: "legal-reader-search-count",
                children: [_e ? Math.min(Q + 1, _e) : 0, " / ", _e]
              }), H && t.jsx("button", {
                type: "button",
                onClick: () => Ve(-1),
                disabled: !_e,
                "aria-label": "上一个匹配",
                children: t.jsx(w, {
                  name: "chevL",
                  size: 14
                })
              }), H && t.jsx("button", {
                type: "button",
                onClick: () => Ve(1),
                disabled: !_e,
                "aria-label": "下一个匹配",
                children: t.jsx(w, {
                  name: "chevR",
                  size: 14
                })
              }), H && t.jsx("button", {
                type: "button",
                className: "legal-reader-search-clear",
                onClick: () => {
                  var L;
                  G(""), (L = ie.current) == null || L.focus();
                },
                "aria-label": "清空正文搜索",
                children: "×"
              })]
            })]
          }), t.jsx("div", {
            className: "legal-detail-body",
            children: K ? t.jsx("div", {
              className: "legal-detail-loading",
              children: "正在加载法规全文…"
            }) : t.jsxs(t.Fragment, {
              children: [ce.status !== "effective" && t.jsxs("div", {
                className: "legal-validity-warning",
                children: [t.jsx(w, {
                  name: "warn",
                  size: 15
                }), t.jsxs("span", {
                  children: [t.jsx("strong", {
                    children: Sr[ce.status]
                  }), "　本文件不是默认现行依据，引用前请结合行为发生时间和后续沿革核对。"]
                })]
              }), ce.contentAvailability === "metadata_only" && t.jsxs("div", {
                className: "legal-content-warning",
                children: [t.jsx(w, {
                  name: "warn",
                  size: 15
                }), t.jsxs("span", {
                  children: [t.jsx("strong", {
                    children: "官方仅提供目录元数据"
                  }), "　可按标题、文号和制定机关发现本文件，但当前库没有可核验正文，不能据此引用具体条文。请通过“官方来源”另行核验原文。"]
                })]
              }), ce.contentAvailability === "ocr_text" && t.jsxs("div", {
                className: "legal-content-warning",
                children: [t.jsx(w, {
                  name: "warn",
                  size: 15
                }), t.jsxs("span", {
                  children: [t.jsx("strong", {
                    children: "图片 OCR 文本，引用前必须核对原图"
                  }), "　本页文字由 channel 在本机从司法部官方页面图片识别，可用于检索和定位，但不作为已核验条文证据。请点击“官方来源”逐字核对后再引用。"]
                })]
              }), ce.history.length > 1 && t.jsxs("section", {
                className: "legal-history",
                children: [t.jsx("h3", {
                  children: "版本沿革"
                }), t.jsx("div", {
                  children: ce.history.map((L, Se) => t.jsxs("button", {
                    type: "button",
                    className: L.bbbs === ce.id || L.highLight ? "current" : "",
                    disabled: !L.bbbs || L.bbbs === ce.id,
                    onClick: () => L.bbbs && void Je(L.bbbs),
                    children: [t.jsx("span", {
                      children: L.gbrq || "日期未标注"
                    }), t.jsx("strong", {
                      children: L.bbbs === ce.id || L.highLight ? "当前查看" : L.status ? Sr[L.status] : "查看版本"
                    })]
                  }, `${L.bbbs || L.gbrq || Se}`))
                })]
              }), ce.contentAvailability !== "metadata_only" && ce.preamble && t.jsx("div", {
                className: "legal-preamble",
                children: t.jsx(Cr, {
                  text: ce.preamble,
                  query: H
                })
              }), t.jsx("div", {
                className: "legal-articles",
                children: ce.articles.map(L => t.jsxs("article", {
                  id: `law-article-${L.index}`,
                  children: [L.context.length > 0 && t.jsx("div", {
                    className: "legal-article-context",
                    children: t.jsx(Cr, {
                      text: L.context.join("　"),
                      query: H
                    })
                  }), L.articleNo && t.jsx("h3", {
                    children: t.jsx(Cr, {
                      text: L.articleNo,
                      query: H
                    })
                  }), t.jsx("p", {
                    children: t.jsx(Cr, {
                      text: L.content,
                      query: H
                    })
                  })]
                }, L.index))
              })]
            })
          })]
        })]
      })]
    }) : t.jsx("section", {
      className: "legal-setup",
      "aria-labelledby": "legal-setup-title",
      "aria-busy": Ke,
      children: t.jsxs("div", {
        className: "legal-setup-card",
        children: [t.jsx("span", {
          className: "legal-setup-icon",
          children: t.jsx(w, {
            name: "scale",
            size: 26
          })
        }), t.jsx("h2", {
          id: "legal-setup-title",
          children: ct
        }), t.jsx("p", {
          children: "下载后可检索法规名称、法条内容，并阅读原文。"
        }), t.jsxs("div", {
          className: "legal-setup-benefits",
          children: [t.jsxs("span", {
            children: [t.jsx(w, {
              name: "drive",
              size: 14
            }), "本地存储 · 离线查阅"]
          }), t.jsxs("span", {
            children: [t.jsx(w, {
              name: "refresh",
              size: 14
            }), "支持断点续传"]
          })]
        }), t.jsxs("div", {
          className: "legal-setup-download",
          children: [t.jsx("div", {
            className: "legal-setup-status",
            role: "status",
            children: e.updatePhase === "downloading" ? t.jsxs(t.Fragment, {
              children: [t.jsxs("strong", {
                children: ["下载进度 ", e.updatePercent ?? 0, "%"]
              }), t.jsxs("span", {
                children: [oi(e.updateDownloadedBytes) || "0 KB", " / ", oi(e.updateBytes) || "正在获取大小"]
              })]
            }) : e.updatePhase === "installing" ? t.jsxs(t.Fragment, {
              children: [t.jsx("strong", {
                children: "正在校验并安装，请保持 channel 开启"
              }), t.jsx("span", {
                children: "完成后自动进入检索页面"
              })]
            }) : t.jsxs(t.Fragment, {
              children: [t.jsx("strong", {
                children: e.updateBytes ? `下载大小 ${oi(e.updateBytes)}` : "首次下载需要联网"
              }), t.jsx("span", {
                children: "建议使用稳定网络，完成后自动启用"
              })]
            })
          }), e.updatePhase === "downloading" && t.jsx("div", {
            className: "legal-setup-progress",
            role: "progressbar",
            "aria-label": "法规库下载进度",
            "aria-valuemin": 0,
            "aria-valuemax": 100,
            "aria-valuenow": e.updatePercent ?? 0,
            children: t.jsx("span", {
              style: {
                width: `${e.updatePercent ?? 0}%`
              }
            })
          }), (ne || e.updatePhase === "error") && t.jsxs("div", {
            className: "legal-setup-error",
            role: "alert",
            children: [t.jsx(w, {
              name: "warn",
              size: 16
            }), t.jsx("span", {
              children: ne || e.error || "下载失败，请检查网络后重试。"
            })]
          }), t.jsxs("button", {
            type: "button",
            className: "btn-black legal-setup-action",
            onClick: () => void rt(),
            disabled: Ke || !window.cn-ref,
            children: [t.jsx(w, {
              name: Ke ? "refresh" : "download",
              size: 16
            }), pt]
          }), t.jsx("small", {
            children: "下载期间可使用其他功能，返回此页查看进度。"
          })]
        })]
      })
    })]
  });
}
export {mk as LawLibraryView};
