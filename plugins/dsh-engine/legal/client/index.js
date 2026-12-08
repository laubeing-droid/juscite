window.__ModuleLoader__.load({id:"@juscite/dsh-legal/client",factory:(require)=>{var module={exports:{}},exports=module.exports;
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// plugins/dsh-engine/legal/client/legal-client.js
var legal_client_exports = {};
__export(legal_client_exports, {
  default: () => legal_client_default
});
module.exports = __toCommonJS(legal_client_exports);
var import_react = __toESM(require("react"), 1);

// plugins/dsh-engine/legal/client/law-library-view.js
var o = __toESM(require("react"), 1);
var t = __toESM(require("react/jsx-runtime"), 1);
var sm = {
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
    children: r.map((c, h2) => l && (e === "star" || e === "quote") || e === "stop" ? t.jsx("path", {
      d: c,
      fill: "currentColor",
      stroke: "none"
    }, h2) : t.jsx("path", {
      d: c
    }, h2))
  });
}
function mt(e) {
  return (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, "");
}
var $d = [{
  id: "cn-ref-cloud",
  name: "channel \u79EF\u5206",
  desc: "\u767B\u5F55\u540E\u4F7F\u7528\u5185\u7F6E\u79EF\u5206 \xB7 \u65E0\u9700\u586B\u5199 Key",
  group: "cn",
  envKey: "cn-ref_AI_SESSION_TOKEN",
  model: "glm-5.3-flash",
  models: ["glm-5.3-flash"]
}, {
  id: "zhipuai",
  name: "\u667A\u8C31 GLM",
  desc: "GLM \u7CFB\u5217 \xB7 \u4E2D\u6587\u6CD5\u5F8B\u573A\u666F\u8868\u73B0\u597D",
  group: "cn",
  envKey: "ZHIPU_API_KEY",
  model: "glm-4.7-flash",
  models: ["glm-4.7-flash", "glm-4.7", "glm-5.3-flash", "glm-5.3-flashx", "glm-5.3", "glm-5.2", "glm-5.1", "glm-5"]
}, {
  id: "zhipuai-coding-plan",
  name: "\u667A\u8C31 Coding Plan",
  desc: "Coding Plan \u8BA2\u9605\u4E13\u7528\u7AEF\u70B9 \xB7 GLM-5.3 \u7CFB\u5217\u8D70\u6B64\u901A\u9053",
  group: "cn",
  envKey: "ZHIPU_API_KEY",
  model: "glm-5.3-flash",
  models: ["glm-5.3-flash", "glm-5.3"]
}, {
  id: "deepseek",
  name: "DeepSeek",
  desc: "DeepSeek V4 \u7CFB\u5217 \xB7 \u63A8\u7406\u4E0E\u957F\u6587\u4E66\u80FD\u529B\u5F3A",
  group: "cn",
  envKey: "DEEPSEEK_API_KEY",
  model: "deepseek-v4-flash",
  models: ["deepseek-v4-flash", "deepseek-v4-pro", "deepseek-flash", "deepseek-v4-flash-vision-exp"]
}, {
  id: "moonshotai-cn",
  name: "Kimi\uFF08\u6708\u4E4B\u6697\u9762\uFF09",
  desc: "Kimi \u7CFB\u5217 \xB7 \u8D85\u957F\u6587\u672C\u4E0E\u5377\u5B97\u9605\u8BFB",
  group: "cn",
  envKey: "MOONSHOT_API_KEY",
  model: "kimi-k3",
  models: ["kimi-k3", "kimi-k2.7-code", "kimi-k2.7-code-highspeed", "kimi-k2.6"]
}, {
  id: "alibaba-cn",
  name: "\u901A\u4E49\u5343\u95EE Qwen",
  desc: "Qwen \u7CFB\u5217 \xB7 \u963F\u91CC\u4E91\u767E\u70BC\uFF08\u4E2D\u56FD\u7AD9\uFF09",
  group: "cn",
  envKey: "DASHSCOPE_API_KEY",
  model: "qwen3.7-max",
  models: ["qwen3.7-max", "qwen3.8-max", "qwen3.8-flash", "qwen3.7-plus", "qwen3.7-flash", "qwen3.6-max-preview"]
}, {
  id: "volcengine",
  name: "\u706B\u5C71\u65B9\u821F\uFF08\u8C46\u5305\uFF09",
  desc: "\u8C46\u5305\u7CFB\u5217 \xB7 \u5B57\u8282\u8DF3\u52A8",
  group: "cn",
  envKey: "ARK_API_KEY",
  model: "doubao-seed-2-1-pro-260628",
  models: ["doubao-seed-2-1-pro-260628", "doubao-seed-2-1-turbo-260628", "doubao-seed-2-0-pro-260215", "doubao-seed-2-0-code-preview-260215", "doubao-seed-2-0-lite-260428", "doubao-seed-2-0-mini-260428"]
}, {
  id: "minimax-cn",
  name: "MiniMax",
  desc: "MiniMax M \u7CFB\u5217 \xB7 \u957F\u4E0A\u4E0B\u6587",
  group: "cn",
  envKey: "MINIMAX_API_KEY",
  model: "MiniMax-M2.5",
  models: ["MiniMax-M2.5", "MiniMax-M3", "MiniMax-M2.7", "MiniMax-M2.5-highspeed", "MiniMax-M2.1", "MiniMax-M2"]
}, {
  id: "siliconflow-cn",
  name: "\u7845\u57FA\u6D41\u52A8",
  desc: "\u805A\u5408\u63A8\u7406 \xB7 DeepSeek/Qwen \u5F00\u6E90\u6A21\u578B",
  group: "cn",
  envKey: "SILICONFLOW_CN_API_KEY",
  model: "deepseek-ai/DeepSeek-V4-Flash",
  models: ["deepseek-ai/DeepSeek-V4-Flash", "deepseek-ai/DeepSeek-V4-Pro", "zai-org/GLM-5.2", "Qwen/Qwen3.6-35B-A3B", "Qwen/Qwen3.5-122B-A10B"]
}, {
  id: "stepfun",
  name: "\u9636\u8DC3\u661F\u8FB0",
  desc: "Step \u7CFB\u5217 \xB7 \u591A\u6A21\u6001",
  group: "cn",
  envKey: "STEPFUN_API_KEY",
  model: "step-3.7-flash",
  models: ["step-3.7-flash", "step-3.5-flash", "step-2-16k", "step-1-32k"]
}, {
  id: "modelscope",
  name: "\u9B54\u642D ModelScope",
  desc: "\u5F00\u6E90\u6A21\u578B\u793E\u533A \xB7 \u63D0\u4F9B\u514D\u8D39\u7528\u91CF",
  group: "cn",
  envKey: "MODELSCOPE_API_KEY",
  model: "Qwen/Qwen3-235B-A22B-Instruct-2507",
  models: ["Qwen/Qwen3-235B-A22B-Instruct-2507", "Qwen/Qwen3-235B-A22B-Thinking-2507", "Qwen/Qwen3-Coder-30B-A3B-Instruct", "ZhipuAI/GLM-4.6", "ZhipuAI/GLM-4.5"]
}, {
  id: "anthropic",
  name: "Anthropic\uFF08Claude\uFF09",
  desc: "Claude \u7CFB\u5217 \xB7 \u957F\u6587\u4E66\u8D77\u8349\u4E0E\u63A8\u7406",
  group: "global",
  envKey: "ANTHROPIC_API_KEY",
  model: "claude-sonnet-4-6",
  models: ["claude-sonnet-4-6", "claude-opus-5", "claude-sonnet-5", "claude-opus-4-8", "claude-opus-4-7", "claude-haiku-4-5"]
}, {
  id: "openai",
  name: "OpenAI\uFF08GPT\uFF09",
  desc: "GPT \u7CFB\u5217 \xB7 \u901A\u7528\u80FD\u529B\u6807\u6746",
  group: "global",
  envKey: "OPENAI_API_KEY",
  model: "gpt-5.6",
  models: ["gpt-5.6", "gpt-5.6-sol", "gpt-5.6-luna", "gpt-5.6-terra", "gpt-5.5-pro", "gpt-5.5", "gpt-5.4", "gpt-5.4-mini", "gpt-5.3-chat-latest", "gpt-5.3-codex"]
}, {
  id: "google",
  name: "Google\uFF08Gemini\uFF09",
  desc: "Gemini \u7CFB\u5217 \xB7 \u8D85\u957F\u4E0A\u4E0B\u6587\u4E0E\u591A\u6A21\u6001",
  group: "global",
  envKey: "GEMINI_API_KEY",
  model: "gemini-3.5-flash",
  models: ["gemini-3.5-flash", "gemini-3.8-flash", "gemini-3.7-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-3.1-pro-preview", "gemini-3.1-flash-lite"]
}, {
  id: "xai",
  name: "xAI\uFF08Grok\uFF09",
  desc: "Grok \u7CFB\u5217",
  group: "global",
  envKey: "XAI_API_KEY",
  model: "grok-4.6",
  models: ["grok-4.6", "grok-4.5", "grok-4.3", "grok-4.20-0309-reasoning"]
}, {
  id: "openrouter",
  name: "OpenRouter",
  desc: "\u805A\u5408\u7F51\u5173 \xB7 \u4E00\u4E2A Key \u8C03\u6570\u767E\u6B3E\u6A21\u578B",
  group: "global",
  envKey: "OPENROUTER_API_KEY",
  models: ["z-ai/glm-5.3-flashx", "deepseek/deepseek-v4.1-flash", "~openai/gpt-terra-latest", "qwen/qwen3.7-max"]
}, {
  id: "groq",
  name: "Groq",
  desc: "\u8D85\u4F4E\u5EF6\u8FDF\u63A8\u7406",
  group: "global",
  envKey: "GROQ_API_KEY",
  model: "llama-3.3-70b-versatile",
  models: ["llama-3.3-70b-versatile", "llama-3.1-8b-instant", "openai/gpt-oss-120b", "openai/gpt-oss-20b", "qwen/qwen3.8-27b", "groq/compound-mini"]
}, {
  id: "mistral",
  name: "Mistral",
  desc: "Mistral \u7CFB\u5217 \xB7 \u6B27\u6D32\u4E3B\u6D41",
  group: "global",
  envKey: "MISTRAL_API_KEY",
  model: "mistral-small-latest",
  models: ["mistral-medium-latest", "mistral-small-latest", "mistral-medium-2604", "mistral-small-2603", "devstral-2512"]
}, {
  id: "togetherai",
  name: "Together AI",
  desc: "\u5F00\u6E90\u6A21\u578B\u6258\u7BA1",
  group: "global",
  envKey: "TOGETHER_API_KEY",
  models: ["deepseek-ai/DeepSeek-V4.1-Flash", "zai-org/GLM-5.3", "zai-org/GLM-5.3-Flash", "moonshotai/Kimi-K3", "MiniMaxAI/MiniMax-M3", "Qwen/Qwen3.7-Max", "deepseek-ai/DeepSeek-V4-Pro"]
}, {
  id: "perplexity",
  name: "Perplexity",
  desc: "Sonar \u7CFB\u5217 \xB7 \u8054\u7F51\u68C0\u7D22\u95EE\u7B54",
  group: "global",
  envKey: "PERPLEXITY_API_KEY",
  model: "sonar-pro",
  models: ["sonar-pro", "sonar-reasoning-pro", "sonar"]
}, {
  id: "fireworks-ai",
  name: "Fireworks AI",
  desc: "\u9AD8\u6027\u80FD\u5F00\u6E90\u6A21\u578B\u63A8\u7406",
  group: "global",
  envKey: "FIREWORKS_API_KEY",
  models: ["accounts/fireworks/routers/glm-fast-latest", "accounts/fireworks/models/glm-5p3", "accounts/fireworks/routers/deepseek-flash-latest", "accounts/fireworks/models/deepseek-v4p1-flash", "accounts/fireworks/models/qwen3p8-2p4t-a95b"]
}, {
  id: "cerebras",
  name: "Cerebras",
  desc: "\u6676\u5706\u7EA7\u52A0\u901F\u63A8\u7406",
  group: "global",
  envKey: "CEREBRAS_API_KEY",
  model: "gpt-oss-120b",
  models: ["gpt-oss-120b", "qwen-3.8-27b"]
}, {
  id: "cohere",
  name: "Cohere",
  desc: "Command \u7CFB\u5217 \xB7 \u4F01\u4E1A\u68C0\u7D22",
  group: "global",
  envKey: "COHERE_API_KEY",
  model: "command-a-plus-05-2026",
  models: ["command-a-plus-05-2026", "command-a-reasoning-08-2025", "command-a-03-2025", "command-r-plus-08-2024", "command-r7b-12-2024", "north-mini-code-1-0"]
}, {
  id: "nvidia",
  name: "NVIDIA NIM",
  desc: "NVIDIA \u6258\u7BA1\u5F00\u6E90\u6A21\u578B",
  group: "global",
  envKey: "NVIDIA_API_KEY",
  models: ["z-ai/glm-5.3", "deepseek-ai/deepseek-v4-pro-0813", "moonshotai/kimi-k3", "nvidia/nemotron-3.5-lightning-30b-a3b"]
}, {
  id: "huggingface",
  name: "Hugging Face",
  desc: "HF Inference \xB7 \u5F00\u6E90\u6A21\u578B",
  group: "global",
  envKey: "HF_TOKEN",
  models: ["deepseek-ai/DeepSeek-V4.1-Flash", "zai-org/GLM-5.3", "moonshotai/Kimi-K3", "Qwen/Qwen3.8-27B"]
}, {
  id: "lmstudio",
  name: "LM Studio",
  desc: "\u672C\u673A 127.0.0.1:1234 \xB7 \u6570\u636E\u4E0D\u51FA\u672C\u673A",
  group: "local",
  envKey: "LMSTUDIO_API_KEY",
  compatBaseURL: "http://127.0.0.1:1234/v1",
  models: ["openai/gpt-oss-20b", "qwen/qwen3-30b-a3b-2507", "qwen/qwen3-coder-30b"]
}, {
  id: "ollama",
  name: "Ollama",
  desc: "\u672C\u673A 127.0.0.1:11434 \xB7 \u6570\u636E\u4E0D\u51FA\u672C\u673A",
  group: "local",
  compatBaseURL: "http://127.0.0.1:11434/v1"
}];
function ci(e) {
  return $d.find((n) => n.id === e);
}
function qj(e) {
  var i, l;
  const n = (i = e.customs) == null ? void 0 : i.find((r) => r.id === e.active), s = ci(e.active);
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
var Ad = {
  location: "unknown",
  providerName: "",
  model: ""
};
var ol = /* @__PURE__ */ new Set();
var lm = 0;
async function xl() {
  const e = ++lm, n = window.cn-ref;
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
  e === lm && JSON.stringify(Ad) !== JSON.stringify(s) && (Ad = s, ol.forEach((a) => a()));
}
var rm = () => {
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
  const c = Yj(), h2 = o.useRef(null), v = o.useRef(false), E = o.useCallback(() => {
    var H, G;
    const S = h2.current, N = S == null ? void 0 : S.querySelector(".page-header-frame"), M = S == null ? void 0 : S.closest("main.page");
    if (!S || !N || !M || !S.getClientRects().length) return;
    const $ = document.querySelector(".titlebar-drag");
    if (S.closest(".pg-detail")) {
      $ == null || $.style.removeProperty("height");
      return;
    }
    delete S.dataset.globalAnchor, S.style.removeProperty("height");
    const m = S.getBoundingClientRect();
    if (!m.width) return;
    const g = M.getBoundingClientRect(), f = getComputedStyle(S), x = Number.parseFloat(f.getPropertyValue("--page-header-inset"));
    S.style.setProperty("--page-header-frame-width", `${Math.max(0, g.width - x * 2)}px`), S.dataset.globalAnchor = "true";
    const D = S.querySelector(".page-header-title-row").getBoundingClientRect().height, W = document.querySelector(".sidebar .brand-wordmark"), X = W == null ? void 0 : W.getBoundingClientRect(), ne = ((H = W == null ? void 0 : W.closest(".sidebar")) == null ? void 0 : H.scrollTop) ?? 0, re = X != null && X.height ? X.top + ne + X.height / 2 - D / 2 : g.top + Number.parseFloat(f.getPropertyValue("--page-header-top")), de = S.querySelector(".page-header-actions");
    let ye = D;
    if (de) {
      const Q = getComputedStyle(de), fe = de.getBoundingClientRect().height - Number.parseFloat(Q.paddingTop) - Number.parseFloat(Q.paddingBottom);
      ye = Math.max(0, (D - fe) / 2), S.style.setProperty("--page-header-actions-top", `${ye}px`);
    }
    const ce = S.querySelector(".page-header-badges").getBoundingClientRect().height, Te = re + Math.min(ye, (D - ce) / 2);
    $ && ($.style.height = `${Math.max(0, Math.min(34, Te))}px`);
    let K = g.right - x;
    const he = (G = document.querySelector(".window-controls")) == null ? void 0 : G.getBoundingClientRect();
    he != null && he.width && re < he.bottom && re + D > he.top && (K = Math.min(K, he.left - 16));
    let P = 0;
    for (let Q = S.parentElement; Q && (P += Q.scrollTop, Q !== M); Q = Q.parentElement) ;
    S.style.setProperty("--page-header-frame-left", `${g.left + x - m.left}px`), S.style.setProperty("--page-header-frame-top", `${re - P - m.top}px`), S.style.setProperty("--page-header-frame-width", `${Math.max(0, K - g.left - x)}px`), S.dataset.globalAnchor = "true";
    const U = r ? Math.max(m.height, re - P - m.top + N.getBoundingClientRect().height) : m.height;
    S.style.height = `${U}px`;
  }, [r]);
  o.useLayoutEffect(() => {
    var N;
    const S = !!((N = h2.current) != null && N.getClientRects().length);
    S && !v.current && E(), v.current = S;
  }), o.useLayoutEffect(() => {
    const S = h2.current, N = S == null ? void 0 : S.querySelector(".page-header-frame"), M = S == null ? void 0 : S.closest("main.page");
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
  const j = c.location === "local" ? "\u672C\u5730 AI" : c.location === "cloud" ? "\u4E91\u7AEF AI" : "AI \u5F85\u786E\u8BA4", p = c.location === "unknown" ? "\u5C1A\u672A\u8BFB\u53D6\u5230\u5F53\u524D AI \u914D\u7F6E\uFF0C\u53EF\u5728\u8BBE\u7F6E\u4E2D\u67E5\u770B\u6216\u9009\u62E9\u6A21\u578B\u3002" : `\u5F53\u524D\u4F7F\u7528${c.providerName}${c.model ? ` \xB7 ${c.model}` : ""}\u3002${c.location === "local" ? "AI \u8BF7\u6C42\u53D1\u9001\u81F3\u914D\u7F6E\u7684\u672C\u673A\u6A21\u578B\u63A5\u53E3\u3002" : "\u4F7F\u7528 AI \u529F\u80FD\u65F6\u6309\u9700\u8C03\u7528\u4E91\u7AEF\u6A21\u578B\uFF0C\u76F8\u5173\u5904\u7406\u5185\u5BB9\u4F1A\u53D1\u9001\u81F3\u6A21\u578B\u670D\u52A1\u3002"}`;
  return t.jsx("header", {
    ref: h2,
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
            "aria-label": "\u6570\u636E\u5B58\u50A8\u4E0E AI \u5904\u7406\u65B9\u5F0F",
            children: [t.jsx(Nm, {
              kind: "storage",
              icon: "drive",
              label: "\u6570\u636E\u5B58\u50A8\u4E8E\u672C\u5730",
              detail: "\u6B64\u9875\u9762\u7684\u5DE5\u4F5C\u6570\u636E\u4E0E\u914D\u7F6E\u4FDD\u5B58\u5728\u672C\u673A\u3002AI \u6216\u5916\u90E8\u670D\u52A1\u6309\u529F\u80FD\u9700\u8981\u8C03\u7528\uFF0C\u5904\u7406\u4F4D\u7F6E\u53E6\u884C\u6807\u660E\u3002"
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
var ck = [{
  key: "current",
  label: "\u73B0\u884C + \u672A\u6807\u6CE8"
}, {
  key: "effective",
  label: "\u4EC5\u73B0\u884C\u6709\u6548"
}, {
  key: "not_yet_effective",
  label: "\u5F85\u751F\u6548"
}, {
  key: "amended",
  label: "\u5DF2\u4FEE\u6539"
}, {
  key: "repealed",
  label: "\u5DF2\u5E9F\u6B62"
}, {
  key: "unknown",
  label: "\u672A\u6807\u6CE8"
}, {
  key: "all",
  label: "\u5168\u90E8"
}];
var Sr = {
  effective: "\u73B0\u884C\u6709\u6548",
  not_yet_effective: "\u5F85\u751F\u6548",
  amended: "\u5DF2\u4FEE\u6539",
  repealed: "\u5DF2\u5E9F\u6B62",
  unknown: "\u5B98\u65B9\u672A\u6807\u6CE8"
};
var ev = "channel.legal-reader.font-size";
var tv = [16, 18, 20, 22, 24];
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
  const n = e.trim().split(/[\s,，。；;、/|]+/u).map((s) => s.trim()).filter(Boolean);
  return [...new Set(n.length ? n : [e.trim()])].sort((s, a) => a.length - s.length);
}
function nv(e, n) {
  const s = e.toLocaleLowerCase(), a = [];
  for (const i of uk(n)) {
    const l = i.toLocaleLowerCase();
    let r = 0;
    for (; l && r < s.length; ) {
      const c = s.indexOf(l, r);
      if (c < 0) break;
      const h2 = c + l.length;
      a.some((v) => c < v.end && h2 > v.start) || a.push({
        start: c,
        end: h2
      }), r = h2;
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
  }), [s, a] = o.useState(false), [i, l] = o.useState(false), r = o.useRef(false), [c, h2] = o.useState([]), [v, E] = o.useState(""), [j, p] = o.useState("current"), [S, N] = o.useState(""), [M, $] = o.useState(""), [m, g] = o.useState([]), [f, x] = o.useState(0), [k, D] = o.useState(1), [W, X] = o.useState(false), [ne, re] = o.useState(""), [de, ye] = o.useState(""), [ce, Te] = o.useState(null), [K, he] = o.useState(false), [P, U] = o.useState(dk), [H, G] = o.useState(""), [Q, fe] = o.useState(0), R = o.useRef(null), ie = o.useRef(null), Ce = o.useRef(null), ve = 20;
  o.useEffect(() => {
    const L = window.cn-ref;
    if (!L) {
      a(true), re("\u8BF7\u5728 channel \u5BA2\u6237\u7AEF\u4E2D\u4E0B\u8F7D\u6CD5\u89C4\u5E93\u3002");
      return;
    }
    let Se = false;
    L.invoke("laws:status").then(async (Fe) => {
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
    }).catch((Fe) => {
      Se || (a(true), re(mt(Fe)));
    });
    const st = L.on("laws:event", (Fe) => {
      Se || n(Fe);
    });
    return () => {
      Se = true, st();
    };
  }, []), o.useEffect(() => {
    if (!e.available || !window.cn-ref) return;
    let L = false;
    return window.cn-ref.invoke("laws:facets").then((Se) => {
      L || h2((Se == null ? void 0 : Se.categories) || []);
    }).catch((Se) => {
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
    } catch {
    }
  }, [P]);
  const Je = o.useCallback(async (L) => {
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
  }, []), q = Math.max(1, Math.ceil(f / ve)), me = !!(v.trim() || j !== "current" || S || M.trim()), _e = o.useMemo(() => {
    if (!ce || !H.trim()) return 0;
    const L = [ce.preamble || "", ...ce.articles.flatMap((Se) => [Se.context.join("\u3000"), Se.articleNo || "", Se.content])].join(`
`);
    return hk(L, H);
  }, [ce, H]);
  o.useEffect(() => {
    fe(0);
  }, [ce == null ? void 0 : ce.id, H]), o.useEffect(() => {
    var st;
    const L = (st = R.current) == null ? void 0 : st.querySelectorAll(".legal-reader-match");
    if (!(L != null && L.length) || !H.trim()) return;
    L.forEach((Fe) => Fe.classList.remove("is-current"));
    const Se = L[Math.min(Q, L.length - 1)];
    Se == null || Se.classList.add("is-current"), Se == null || Se.scrollIntoView({
      block: "center",
      behavior: "smooth"
    });
  }, [Q, ce == null ? void 0 : ce.id, _e, H]), o.useEffect(() => {
    if (!ce) return;
    const L = (Se) => {
      var st, Fe, Qe;
      (Se.ctrlKey || Se.metaKey) && Se.key.toLocaleLowerCase() === "f" ? (Se.preventDefault(), (st = ie.current) == null || st.focus(), (Fe = ie.current) == null || Fe.select()) : Se.key === "Escape" && document.activeElement === ie.current && (G(""), (Qe = ie.current) == null || Qe.blur());
    };
    return window.addEventListener("keydown", L), () => window.removeEventListener("keydown", L);
  }, [ce]), o.useEffect(() => {
    const L = (Se) => {
      const st = Ce.current;
      st != null && st.open && !st.contains(Se.target) && st.removeAttribute("open");
    };
    return document.addEventListener("pointerdown", L), () => document.removeEventListener("pointerdown", L);
  }, []);
  const qe = o.useMemo(() => e.updatePhase === "available" ? `\u53D1\u73B0 ${e.latestVersion} \xB7 ${oi(e.updateBytes)}` : e.updatePhase === "downloading" ? `\u6B63\u5728\u4E0B\u8F7D\u6CD5\u89C4\u66F4\u65B0 ${e.updatePercent ?? 0}%` : e.updatePhase === "installing" ? "\u6B63\u5728\u5B89\u5168\u5B89\u88C5" : e.updatePhase === "checking" ? "\u6B63\u5728\u68C0\u67E5\u66F4\u65B0" : e.updatePhase === "error" ? e.error || "\u66F4\u65B0\u68C0\u67E5\u5931\u8D25" : `\u6CD5\u89C4\u5E93 ${e.dataVersion} \xB7 ${e.documentCount || 0} \u4EFD`, [e]), xt = o.useMemo(() => e.updatePhase === "available" ? "\u70B9\u51FB\u4E0B\u8F7D\u5E76\u5B89\u5168\u5B89\u88C5" : e.updatePhase === "downloading" ? `${oi(e.updateDownloadedBytes) || "0 KB"} / ${oi(e.updateBytes) || "\u672A\u77E5\u5927\u5C0F"}` : e.updatePhase === "installing" ? "\u6B63\u5728\u6821\u9A8C\u5E76\u539F\u5B50\u66FF\u6362\uFF0C\u8BF7\u4FDD\u6301\u5E94\u7528\u5F00\u542F" : e.updatePhase === "checking" ? "\u6B63\u5728\u8FDE\u63A5\u66F4\u65B0\u670D\u52A1" : e.updatePhase === "error" ? "\u70B9\u51FB\u91CD\u65B0\u68C0\u67E5" : "\u70B9\u51FB\u68C0\u67E5\u6700\u65B0\u7248\u672C", [e]), rt = async () => {
    if (!(!window.cn-ref || r.current || ["checking", "downloading", "installing"].includes(e.updatePhase))) {
      r.current = true, l(true), re("");
      try {
        let L = e;
        L.updatePhase !== "available" && (L = await window.cn-ref.invoke("laws:update:check"), n(L)), (!e.available || e.updatePhase === "available") && L.updatePhase === "available" ? n(await window.cn-ref.invoke("laws:update:install")) : !L.available && L.updatePhase === "current" && re("\u6682\u65F6\u6CA1\u6709\u53EF\u4E0B\u8F7D\u7684\u6CD5\u89C4\u5E93\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002");
      } catch (L) {
        re(mt(L));
      } finally {
        r.current = false, l(false);
      }
    }
  }, Ke = !s || i || ["checking", "downloading", "installing"].includes(e.updatePhase), ct = s ? e.updatePhase === "downloading" ? "\u6B63\u5728\u4E0B\u8F7D\u6CD5\u89C4\u5E93" : e.updatePhase === "installing" ? "\u6B63\u5728\u5B89\u88C5\u6CD5\u89C4\u5E93" : "\u4E0B\u8F7D\u672C\u5730\u6CD5\u89C4\u5E93" : "\u6B63\u5728\u8BFB\u53D6\u6CD5\u89C4\u5E93\u72B6\u6001", pt = s ? e.updatePhase === "checking" ? "\u6B63\u5728\u83B7\u53D6\u4E0B\u8F7D\u4FE1\u606F\u2026" : e.updatePhase === "downloading" ? `\u6B63\u5728\u4E0B\u8F7D ${e.updatePercent ?? 0}%` : e.updatePhase === "installing" ? "\u6B63\u5728\u5B89\u88C5\u2026" : i ? "\u6B63\u5728\u51C6\u5907\u4E0B\u8F7D\u2026" : e.updatePhase === "error" || ne ? "\u91CD\u8BD5\u4E0B\u8F7D" : "\u4E0B\u8F7D\u5E76\u542F\u7528\u6CD5\u89C4\u5E93" : "\u6B63\u5728\u8BFB\u53D6\u2026", wt = () => {
    E(""), p("current"), N(""), $("");
  }, Ve = (L) => {
    _e && fe((Se) => (Se + L + _e) % _e);
  };
  return t.jsxs("div", {
    className: "pg-legal-data",
    children: [t.jsx(Os, {
      title: "\u6CD5\u5F8B\u6CD5\u89C4",
      className: "legal-data-head",
      reserveVisualSpace: true,
      description: t.jsxs(t.Fragment, {
        children: [t.jsx("span", {
          title: e.sourceName || void 0,
          children: "channel \u672C\u5730\u6CD5\u89C4\u5E93"
        }), e.sourceDatasetCount && e.sourceDatasetCount > 1 ? ` \xB7 ${e.sourceDatasetCount} \u4E2A\u5B98\u65B9\u6570\u636E\u96C6` : ""]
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
            "aria-label": `\u4E0B\u8F7D\u8FDB\u5EA6 ${e.updatePercent ?? 0}%`,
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
          children: "\u67E5\u770B\u6570\u636E\u8986\u76D6\u8303\u56F4"
        }), t.jsxs("div", {
          className: "legal-coverage-panel",
          children: [t.jsxs("header", {
            children: [t.jsx("strong", {
              children: "\u5F53\u524D\u5DF2\u5B89\u88C5\u6CD5\u89C4\u5E93"
            }), t.jsxs("span", {
              children: ["\u5171 ", ((gt = e.documentCount) == null ? void 0 : gt.toLocaleString("zh-CN")) || 0, " \u4EFD \xB7 \u6570\u636E\u7248\u672C ", e.dataVersion || "\u672A\u6807\u6CE8"]
            })]
          }), t.jsx("div", {
            className: "legal-coverage-list",
            children: e.sourceCoverage.map((L, Se) => {
              const st = L.included.map((Fe) => Fe.label);
              return t.jsxs("section", {
                children: [t.jsxs("div", {
                  children: [t.jsx("strong", {
                    children: st.join("\u3001") || L.dataset || `\u6570\u636E\u96C6 ${Se + 1}`
                  }), t.jsxs("span", {
                    children: [L.catalogCount.toLocaleString("zh-CN"), " \u4EFD"]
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
            children: "\u8986\u76D6\u8303\u56F4\u968F\u6CD5\u89C4\u5E93\u7248\u672C\u66F4\u65B0\uFF1B\u68C0\u7D22\u4E0E\u5F15\u7528\u4EE5\u5F53\u524D\u5DF2\u5B89\u88C5\u7248\u672C\u4E3A\u51C6\u3002"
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
            onChange: (L) => E(L.target.value),
            placeholder: "\u641C\u7D22\u6CD5\u89C4\u540D\u79F0\u3001\u6CD5\u6761\u5185\u5BB9\uFF0C\u4F8B\u5982\uFF1A\u52B3\u52A8\u5408\u540C \u7ECF\u6D4E\u8865\u507F",
            autoFocus: true
          }), v && t.jsx("button", {
            type: "button",
            onClick: () => E(""),
            "aria-label": "\u6E05\u7A7A\u641C\u7D22",
            children: "\xD7"
          })]
        }), t.jsxs("div", {
          className: "legal-filters",
          children: [t.jsx("div", {
            className: "legal-status-tabs",
            children: ck.map((L) => t.jsx("button", {
              type: "button",
              "aria-pressed": j === L.key,
              className: j === L.key ? "active" : "",
              onClick: () => p(L.key),
              children: L.label
            }, L.key))
          }), t.jsxs("label", {
            children: [t.jsx("span", {
              children: "\u6587\u79CD"
            }), t.jsxs("select", {
              value: S,
              onChange: (L) => N(L.target.value),
              children: [t.jsx("option", {
                value: "",
                children: "\u5168\u90E8\u6587\u79CD"
              }), c.map((L) => t.jsxs("option", {
                value: L.key,
                children: [L.label, "\uFF08", L.count, "\uFF09"]
              }, L.key))]
            })]
          }), t.jsxs("label", {
            children: [t.jsx("span", {
              children: "\u5730\u533A / \u5236\u5B9A\u673A\u5173"
            }), t.jsx("input", {
              value: M,
              onChange: (L) => $(L.target.value),
              placeholder: "\u4F8B\u5982\uFF1A\u6DF1\u5733\u5E02\u3001\u5E7F\u4E1C\u7701\u4EBA\u5927"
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
                children: W ? "\u68C0\u7D22\u4E2D" : f.toLocaleString("zh-CN")
              }), t.jsx("span", {
                children: W ? "\u8BF7\u7A0D\u5019\u2026" : "\u4EFD\u6CD5\u89C4"
              }), j === "current" && t.jsx("em", {
                children: "\u542B\u5B98\u65B9\u672A\u7EDF\u4E00\u6807\u6CE8\u6548\u529B\u7684\u89C4\u7AE0\uFF0C\u5F15\u7528\u524D\u8BF7\u6838\u9A8C"
              }), !["current", "effective"].includes(j) && t.jsx("em", {
                children: "\u5305\u542B\u975E\u9ED8\u8BA4\u73B0\u884C\u4F9D\u636E\uFF0C\u8BF7\u6838\u5BF9\u9002\u7528\u65F6\u95F4"
              })]
            }), me && t.jsx("button", {
              type: "button",
              onClick: wt,
              children: "\u91CD\u7F6E\u7B5B\u9009"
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
              children: "\u6CA1\u6709\u627E\u5230\u5339\u914D\u6CD5\u89C4"
            }), t.jsx("span", {
              children: "\u5C1D\u8BD5\u7F29\u77ED\u5173\u952E\u8BCD\uFF0C\u6216\u8C03\u6574\u6548\u529B\u72B6\u6001\u548C\u6587\u79CD\u3002"
            }), me && t.jsx("button", {
              type: "button",
              onClick: wt,
              children: "\u6E05\u9664\u5168\u90E8\u7B5B\u9009"
            })]
          }) : t.jsx("div", {
            className: "legal-result-list",
            children: m.map((L) => t.jsxs("button", {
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
                  children: L.category || "\u6CD5\u5F8B\u6587\u4EF6"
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
                    children: [L.effectiveDate, " \u751F\u6548"]
                  })]
                })]
              }), L.snippet && t.jsxs("p", {
                children: [L.articleNo && t.jsxs("b", {
                  children: [L.articleNo, "\u3000"]
                }), t.jsx(Bm, {
                  text: L.snippet,
                  query: v
                })]
              }), t.jsxs("footer", {
                children: [t.jsx("span", {
                  children: L.contentAvailability === "metadata_only" ? "\u4EC5\u76EE\u5F55\u5143\u6570\u636E" : L.contentAvailability === "ocr_text" ? "OCR \u6587\u672C\u5F85\u6838\u9A8C" : L.articleCount ? `${L.articleCount} \u6761` : "\u5168\u6587\u6587\u4EF6"
                }), t.jsxs("span", {
                  children: [L.contentAvailability === "metadata_only" ? "\u67E5\u770B\u76EE\u5F55\u4FE1\u606F" : "\u67E5\u770B\u5168\u6587", t.jsx(w, {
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
              onClick: () => D((L) => L - 1),
              children: "\u4E0A\u4E00\u9875"
            }), t.jsxs("span", {
              children: [k, " / ", q]
            }), t.jsx("button", {
              disabled: k >= q,
              onClick: () => D((L) => L + 1),
              children: "\u4E0B\u4E00\u9875"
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
              "aria-label": "\u5173\u95ED\u8BE6\u60C5",
              children: "\xD7"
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
                    children: "\u6587\u53F7"
                  }), ce.documentNumber]
                }), ce.issuingAuthority && t.jsxs("span", {
                  children: [t.jsx("b", {
                    children: "\u5236\u5B9A\u673A\u5173"
                  }), ce.issuingAuthority]
                }), ce.publicationDate && t.jsxs("span", {
                  children: [t.jsx("b", {
                    children: "\u516C\u5E03\u65E5\u671F"
                  }), ce.publicationDate]
                }), ce.effectiveDate && t.jsxs("span", {
                  children: [t.jsx("b", {
                    children: "\u65BD\u884C\u65E5\u671F"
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
                }), "\u5B98\u65B9\u6765\u6E90"]
              })]
            })]
          }), t.jsxs("div", {
            className: "legal-reader-toolbar",
            children: [t.jsxs("details", {
              ref: Ce,
              className: "legal-reader-font-menu",
              children: [t.jsxs("summary", {
                "aria-label": `\u6B63\u6587\u5B57\u53F7 ${P} \u50CF\u7D20`,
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
                    children: "\u6B63\u6587\u5B57\u53F7"
                  }), t.jsxs("span", {
                    children: [P, "px"]
                  })]
                }), t.jsx("div", {
                  children: tv.map((L) => t.jsx("button", {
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
                onChange: (L) => G(L.target.value),
                onKeyDown: (L) => {
                  L.key === "Enter" && (L.preventDefault(), Ve(L.shiftKey ? -1 : 1));
                },
                placeholder: "\u5728\u6B63\u6587\u4E2D\u641C\u7D22\uFF08Ctrl+F\uFF09",
                "aria-label": "\u5728\u6CD5\u89C4\u6B63\u6587\u4E2D\u641C\u7D22"
              }), H && t.jsxs("span", {
                className: "legal-reader-search-count",
                children: [_e ? Math.min(Q + 1, _e) : 0, " / ", _e]
              }), H && t.jsx("button", {
                type: "button",
                onClick: () => Ve(-1),
                disabled: !_e,
                "aria-label": "\u4E0A\u4E00\u4E2A\u5339\u914D",
                children: t.jsx(w, {
                  name: "chevL",
                  size: 14
                })
              }), H && t.jsx("button", {
                type: "button",
                onClick: () => Ve(1),
                disabled: !_e,
                "aria-label": "\u4E0B\u4E00\u4E2A\u5339\u914D",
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
                "aria-label": "\u6E05\u7A7A\u6B63\u6587\u641C\u7D22",
                children: "\xD7"
              })]
            })]
          }), t.jsx("div", {
            className: "legal-detail-body",
            children: K ? t.jsx("div", {
              className: "legal-detail-loading",
              children: "\u6B63\u5728\u52A0\u8F7D\u6CD5\u89C4\u5168\u6587\u2026"
            }) : t.jsxs(t.Fragment, {
              children: [ce.status !== "effective" && t.jsxs("div", {
                className: "legal-validity-warning",
                children: [t.jsx(w, {
                  name: "warn",
                  size: 15
                }), t.jsxs("span", {
                  children: [t.jsx("strong", {
                    children: Sr[ce.status]
                  }), "\u3000\u672C\u6587\u4EF6\u4E0D\u662F\u9ED8\u8BA4\u73B0\u884C\u4F9D\u636E\uFF0C\u5F15\u7528\u524D\u8BF7\u7ED3\u5408\u884C\u4E3A\u53D1\u751F\u65F6\u95F4\u548C\u540E\u7EED\u6CBF\u9769\u6838\u5BF9\u3002"]
                })]
              }), ce.contentAvailability === "metadata_only" && t.jsxs("div", {
                className: "legal-content-warning",
                children: [t.jsx(w, {
                  name: "warn",
                  size: 15
                }), t.jsxs("span", {
                  children: [t.jsx("strong", {
                    children: "\u5B98\u65B9\u4EC5\u63D0\u4F9B\u76EE\u5F55\u5143\u6570\u636E"
                  }), "\u3000\u53EF\u6309\u6807\u9898\u3001\u6587\u53F7\u548C\u5236\u5B9A\u673A\u5173\u53D1\u73B0\u672C\u6587\u4EF6\uFF0C\u4F46\u5F53\u524D\u5E93\u6CA1\u6709\u53EF\u6838\u9A8C\u6B63\u6587\uFF0C\u4E0D\u80FD\u636E\u6B64\u5F15\u7528\u5177\u4F53\u6761\u6587\u3002\u8BF7\u901A\u8FC7\u201C\u5B98\u65B9\u6765\u6E90\u201D\u53E6\u884C\u6838\u9A8C\u539F\u6587\u3002"]
                })]
              }), ce.contentAvailability === "ocr_text" && t.jsxs("div", {
                className: "legal-content-warning",
                children: [t.jsx(w, {
                  name: "warn",
                  size: 15
                }), t.jsxs("span", {
                  children: [t.jsx("strong", {
                    children: "\u56FE\u7247 OCR \u6587\u672C\uFF0C\u5F15\u7528\u524D\u5FC5\u987B\u6838\u5BF9\u539F\u56FE"
                  }), "\u3000\u672C\u9875\u6587\u5B57\u7531 channel \u5728\u672C\u673A\u4ECE\u53F8\u6CD5\u90E8\u5B98\u65B9\u9875\u9762\u56FE\u7247\u8BC6\u522B\uFF0C\u53EF\u7528\u4E8E\u68C0\u7D22\u548C\u5B9A\u4F4D\uFF0C\u4F46\u4E0D\u4F5C\u4E3A\u5DF2\u6838\u9A8C\u6761\u6587\u8BC1\u636E\u3002\u8BF7\u70B9\u51FB\u201C\u5B98\u65B9\u6765\u6E90\u201D\u9010\u5B57\u6838\u5BF9\u540E\u518D\u5F15\u7528\u3002"]
                })]
              }), ce.history.length > 1 && t.jsxs("section", {
                className: "legal-history",
                children: [t.jsx("h3", {
                  children: "\u7248\u672C\u6CBF\u9769"
                }), t.jsx("div", {
                  children: ce.history.map((L, Se) => t.jsxs("button", {
                    type: "button",
                    className: L.bbbs === ce.id || L.highLight ? "current" : "",
                    disabled: !L.bbbs || L.bbbs === ce.id,
                    onClick: () => L.bbbs && void Je(L.bbbs),
                    children: [t.jsx("span", {
                      children: L.gbrq || "\u65E5\u671F\u672A\u6807\u6CE8"
                    }), t.jsx("strong", {
                      children: L.bbbs === ce.id || L.highLight ? "\u5F53\u524D\u67E5\u770B" : L.status ? Sr[L.status] : "\u67E5\u770B\u7248\u672C"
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
                children: ce.articles.map((L) => t.jsxs("article", {
                  id: `law-article-${L.index}`,
                  children: [L.context.length > 0 && t.jsx("div", {
                    className: "legal-article-context",
                    children: t.jsx(Cr, {
                      text: L.context.join("\u3000"),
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
          children: "\u4E0B\u8F7D\u540E\u53EF\u68C0\u7D22\u6CD5\u89C4\u540D\u79F0\u3001\u6CD5\u6761\u5185\u5BB9\uFF0C\u5E76\u9605\u8BFB\u539F\u6587\u3002"
        }), t.jsxs("div", {
          className: "legal-setup-benefits",
          children: [t.jsxs("span", {
            children: [t.jsx(w, {
              name: "drive",
              size: 14
            }), "\u672C\u5730\u5B58\u50A8 \xB7 \u79BB\u7EBF\u67E5\u9605"]
          }), t.jsxs("span", {
            children: [t.jsx(w, {
              name: "refresh",
              size: 14
            }), "\u652F\u6301\u65AD\u70B9\u7EED\u4F20"]
          })]
        }), t.jsxs("div", {
          className: "legal-setup-download",
          children: [t.jsx("div", {
            className: "legal-setup-status",
            role: "status",
            children: e.updatePhase === "downloading" ? t.jsxs(t.Fragment, {
              children: [t.jsxs("strong", {
                children: ["\u4E0B\u8F7D\u8FDB\u5EA6 ", e.updatePercent ?? 0, "%"]
              }), t.jsxs("span", {
                children: [oi(e.updateDownloadedBytes) || "0 KB", " / ", oi(e.updateBytes) || "\u6B63\u5728\u83B7\u53D6\u5927\u5C0F"]
              })]
            }) : e.updatePhase === "installing" ? t.jsxs(t.Fragment, {
              children: [t.jsx("strong", {
                children: "\u6B63\u5728\u6821\u9A8C\u5E76\u5B89\u88C5\uFF0C\u8BF7\u4FDD\u6301 channel \u5F00\u542F"
              }), t.jsx("span", {
                children: "\u5B8C\u6210\u540E\u81EA\u52A8\u8FDB\u5165\u68C0\u7D22\u9875\u9762"
              })]
            }) : t.jsxs(t.Fragment, {
              children: [t.jsx("strong", {
                children: e.updateBytes ? `\u4E0B\u8F7D\u5927\u5C0F ${oi(e.updateBytes)}` : "\u9996\u6B21\u4E0B\u8F7D\u9700\u8981\u8054\u7F51"
              }), t.jsx("span", {
                children: "\u5EFA\u8BAE\u4F7F\u7528\u7A33\u5B9A\u7F51\u7EDC\uFF0C\u5B8C\u6210\u540E\u81EA\u52A8\u542F\u7528"
              })]
            })
          }), e.updatePhase === "downloading" && t.jsx("div", {
            className: "legal-setup-progress",
            role: "progressbar",
            "aria-label": "\u6CD5\u89C4\u5E93\u4E0B\u8F7D\u8FDB\u5EA6",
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
              children: ne || e.error || "\u4E0B\u8F7D\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u7F51\u7EDC\u540E\u91CD\u8BD5\u3002"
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
            children: "\u4E0B\u8F7D\u671F\u95F4\u53EF\u4F7F\u7528\u5176\u4ED6\u529F\u80FD\uFF0C\u8FD4\u56DE\u6B64\u9875\u67E5\u770B\u8FDB\u5EA6\u3002"
          })]
        })]
      })
    })]
  });
}

// plugins/dsh-engine/legal/client/legal-client.js
var h = import_react.default.createElement;
var plugin = {
  name: "juscite-legal-client",
  inject: ["slots"],
  apply(ctx) {
    ctx.slots.register({ name: "sidebar.pages", key: "legal-library", id: "legal-library", scope: "application", category: "knowledge", label: "\u6CD5\u5F8B\u6CD5\u89C4", order: 25 }, (props) => h(mk, props));
  }
};
var legal_client_default = plugin;

const __plugin=module.exports.default??module.exports;return __plugin;}});
