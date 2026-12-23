/**
 * 法律法规页视图（P05-W61）。
 *
 * 来源（SOURCE.md / PROVENANCE.md 为正本）：legacy-host 桌面客户端 renderer 提取件
 * `补读源码/legacy-host-law-view-original.mjs`（竞品观察件，无 LICENSE/NOTICE，闭源
 * 应用提取件不标任何宽许可）。PREP-01 曾逐字节照搬本文件；本包按施工单做
 * lawApi 适配，改动点全部列名如下（其余逻辑/结构保持原提取件）：
 *   1. 原 mk() → LawLibraryView({ lawApi })；全部 window.<legacy-host>.invoke/on
 *      通道改为局部 lawApi 调用（status/facets/search/get/updateCheck/
 *      updateInstall/openSource，见 ./law-api.js）。
 *   2. 删除 legacy-host 壳耦合段（provider 清单 $d 与 AI 徽章 store ci/qj/Ad/ol/lm/
 *      xl/rm/Vj/Yj、页头框架 Nm/Os 的 titlebar 拖锚逻辑）——juscite 壳无这些
 *      DOM/通道；页头换本文件内 PageHeader（保标题/描述/操作插槽）。
 *   3. 效力状态组吸收 K0059 差异：ck 删母本 'effective' 重复组、增 'expired'
 *      （05 已失效）；默认组 current 只含官方标注现行（母本默认混入 unknown
 *      ——此处改为 unknown 独立可筛、不冒现行）。
 *   4. 文案去 legacy-host 化（「legacy-host 本地法规库」等 → 本机法规镜像口径），不要求
 *      legacy-host 账号；缺镜像显示真实安装/失败状态。
 *   5. import './law-library.css'（作用域 .juscite-law-library，构建器经
 *      ctx.effect 注册并随卸载清理）。
 * 保原功能：目录检索、关键词高亮（mark/上下匹配定位）、字号（16-24px）、
 * 版本沿革、翻页、官方来源按钮。
 */
import * as o from 'react';
import * as t from 'react/jsx-runtime';
import './law-library.css';
const sm = {
  drive: ["M5.5 5.5h13l3 9h-19l3-9Z", "M2.5 14.5v4a1 1 0 0 0 1 1h17a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-4", "M16 17h.01M18.5 17h.01"],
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
  skill: ["M5.5 4h3A1.5 1.5 0 0 1 10 5.5v3A1.5 1.5 0 0 1 8.5 10h-3A1.5 1.5 0 0 1 4 8.5v-3A1.5 1.5 0 0 1 5.5 4Z", "M15.5 4h3A1.5 1.5 0 0 1 20 5.5v3a1.5 1.5 0 0 1-1.5 1.5h-3A1.5 1.5 0 0 1 14 8.5v-3A1.5 1.5 0 0 1 15.5 4Z", "M5.5 14h3A1.5 1.5 0 0 1 10 15.5v3A1.5 1.5 0 0 1 8.5 20h-3A1.5 1.5 0 0 1 4 18.5v-3A1.5 1.5 0 0 1 5.5 14Z", "M15.5 14h3A1.5 1.5 0 0 1 20 15.5v3a1.5 1.5 0 0 1-1.5 1.5h-3A1.5 1.5 0 0 1 14 18.5v-3a1.5 1.5 0 0 1 1.5-1.5Z"],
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
  image: ["M4 6.5A1.5 1.5 0 0 1 5.5 5h13A1.5 1.5 0 0 1 20 6.5v11a1 1 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5v-11Z", "m5 17 5-5.5 3.5 4 2.5-2.5 3 4", "M9.5 10a1.3 1.3 0 1 0 0-2.6 1.3 1.3 0 0 0 0 2.6Z"],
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
  users: ["M9.5 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z", "M3 19.5a6.5 6.5 0 0 1 13 0", "M16 4.6a3.5 3.5 0 0 1 0 6.3", "M17.5 13.6a3.5 3.5 0 0 1 3.5 5.9"],
  judge: ["M12 3v3", "M5 6h14", "M7 6l-2.2 5.2a2.6 2.6 0 0 0 4.4 0L7 6Z", "M17 6l-2.2 5.2a2.6 2.6 0 0 0 4.4 0L17 6Z", "M12 6v13", "M8.5 19h7"],
  trash: ["M4.5 6.5h15", "M8.5 6.5V5a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v1.5", "m6.5 6.5.9 12.6a1 1 0 0 0 1 .9h7.2a1 1 0 0 0 1-.9l.9-12.6", "M10 10.5v5.5", "M14 10.5v5.5"],
  warn: ["M12 4 2.8 19.5h18.4L12 4Z", "M12 10v4.2", "M12 16.8h.01"],
  info: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z", "M12 10.5v5", "M12 8h.01"]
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
/** 页头（juscite 侧替代 legacy-host 的 Os 页头框架：仅保标题/描述/操作/子内容插槽，
 * 无 titlebar 拖锚与 AI 徽章——那些依赖 legacy-host 壳 DOM 与 settings 通道）。 */
function PageHeader({
  title: e,
  description: n,
  actions: a,
  children: i,
  className: l = ""
}) {
  return t.jsx("header", {
    className: `legal-data-head ${l}`.trim(),
    children: t.jsxs("div", {
      children: [t.jsx("h1", {
        children: e
      }), n && t.jsx("p", {
        className: "legal-data-description",
        children: n
      }), i, a]
    })
  });
}
/** 效力状态组（K0059 吸收：current 默认组只含官方标注现行；unknown 独立组
 * 不冒现行；母本重复的 'effective' 组删除，补 'expired'（05 已失效）可筛）。 */
const ck = [{
  key: "current",
  label: "现行有效"
}, {
  key: "not_yet_effective",
  label: "尚未施行"
}, {
  key: "amended",
  label: "已修改"
}, {
  key: "repealed",
  label: "已废止"
}, {
  key: "expired",
  label: "已失效"
}, {
  key: "unknown",
  label: "未标注"
}, {
  key: "all",
  label: "全部"
}];
const Sr = {
  "01": "现行有效",
  "02": "尚未施行",
  "03": "已修改",
  "04": "已废止",
  "05": "已失效",
  not_yet_effective: "尚未施行",
  amended: "已修改",
  repealed: "已废止",
  expired: "已失效",
  unknown: "官方未标注"
};
const ev = "juscite.legal-reader.font-size";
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
function LawLibraryView({
  lawApi
}) {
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
    if (!lawApi) {
      a(true), re("法规库接口未接入：请确认 legal 插件已启用。");
      return;
    }
    let Se = false;
    lawApi.status().then(async Fe => {
      if (Se) return;
      const Qe = Fe;
      if (n(Qe), a(true), !Qe.available && ["idle", "current"].includes(Qe.updatePhase)) {
        n({
          ...Qe,
          updatePhase: "checking"
        });
        const De = await lawApi.updateCheck();
        Se || n(De);
      }
    }).catch(Fe => {
      Se || (a(true), re(mt(Fe)));
    });
    return () => {
      Se = true;
    };
  }, []), o.useEffect(() => {
    if (!e.available || !lawApi) return;
    let L = false;
    return lawApi.facets().then(Se => {
      L || h((Se == null ? void 0 : Se.categories) || []);
    }).catch(Se => {
      L || re(mt(Se));
    }), () => {
      L = true;
    };
  }, [e.available, e.dataVersion]);
  const Oe = o.useCallback(async () => {
    if (!(!e.available || !lawApi)) {
      X(true), re("");
      try {
        const L = await lawApi.search({
          q: v,
          status: j,
          fieldCode: S || void 0,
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
      if (lawApi) {
        ye(L), G(""), fe(0), he(true);
        try {
          Te(await lawApi.get({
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
  const qe = o.useMemo(() => e.updatePhase === "available" ? `发现镜像更新 ${e.latestVersion || ""} · ${oi(e.updateBytes)}` : e.updatePhase === "downloading" ? `正在下载镜像更新 ${e.updatePercent ?? 0}%` : e.updatePhase === "installing" ? "正在安全安装" : e.updatePhase === "checking" ? "正在检查镜像更新" : e.updatePhase === "error" ? e.error || "镜像更新检查失败" : `本机法规镜像${e.complete === false ? "不完整" : "就绪"} · 指纹 ${e.dataVersion || "—"}`, [e]),
    xt = o.useMemo(() => e.updatePhase === "available" ? "点击经官方哈希链核对后安装" : e.updatePhase === "downloading" ? `${oi(e.updateDownloadedBytes) || "0 KB"} / ${oi(e.updateBytes) || "未知大小"}` : e.updatePhase === "installing" ? "正在校验并原子替换，请保持应用开启" : e.updatePhase === "checking" ? "正在连接更新服务" : e.updatePhase === "error" ? "点击重新检查" : "点击检查最新版本", [e]),
    rt = async () => {
      if (!(!lawApi || r.current || ["checking", "downloading", "installing"].includes(e.updatePhase))) {
        r.current = true, l(true), re("");
        try {
          let L = e;
          L.updatePhase !== "available" && (L = await lawApi.updateCheck(), n(L)), (!e.available || e.updatePhase === "available") && L.updatePhase === "available" ? n(await lawApi.updateInstall()) : !L.available && L.updatePhase === "current" && re("本机法规镜像已是可用状态，没有可下载的更新。");
        } catch (L) {
          re(mt(L));
        } finally {
          r.current = false, l(false);
        }
      }
    },
    Ke = !s || i || ["checking", "downloading", "installing"].includes(e.updatePhase),
    ct = s ? e.updatePhase === "downloading" ? "正在下载法规镜像" : e.updatePhase === "installing" ? "正在安装法规镜像" : "获取本机法规镜像" : "正在读取法规镜像状态",
    pt = s ? e.updatePhase === "checking" ? "正在获取下载信息…" : e.updatePhase === "downloading" ? `正在下载 ${e.updatePercent ?? 0}%` : e.updatePhase === "installing" ? "正在安装…" : i ? "正在准备下载…" : e.updatePhase === "error" || ne ? "重试" : "检查并获取镜像更新" : "正在读取…",
    wt = () => {
      E(""), p("current"), N(""), $("");
    },
    Ve = L => {
      _e && fe(Se => (Se + L + _e) % _e);
    };
  return t.jsxs("div", {
    className: "juscite-law-library",
    children: [t.jsx(PageHeader, {
      title: "法律法规",
      description: t.jsxs(t.Fragment, {
        children: [t.jsx("span", {
          title: e.sourceName || void 0,
          children: "本机法规镜像 · lccc 唯一入口"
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
              children: "当前已安装法规镜像"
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
            children: "覆盖范围随法规镜像更新；检索与引用以当前已安装版本为准。"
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
            placeholder: "搜索法规名称、文号，例如：劳动合同 诉讼费用",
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
              children: "文件类型原码"
            }), t.jsxs("select", {
              value: S,
              onChange: L => N(L.target.value),
              children: [t.jsx("option", {
                value: "",
                children: "全部（未核字典）"
              }), c.map(L => t.jsxs("option", {
                value: L.key,
                children: [L.label, " · ", L.count]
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
                children: "仅含官方标注现行有效的文件；未标注效力的在「未标注」组单独核对"
              }), !["current", "all"].includes(j) && t.jsx("em", {
                children: "包含非现行依据，引用前请核对适用时间"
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
              children: "尝试缩短关键词，或调整效力状态和筛选。"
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
                  children: Sr[L.status] || "官方未标注"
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
                    children: [L.effectiveDate, " 施行"]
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
                  children: L.contentAvailability === "metadata_only" ? "仅目录元数据" : L.articleCount ? `${L.articleCount} 条` : "全文文件"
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
                children: Sr[ce.status] || "官方未标注"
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
              }), t.jsx("button", {
                type: "button",
                className: "legal-source-button",
                title: ce.sourceUrl || "镜像未提供原文链接",
                onClick: () => lawApi.openSource({
                  id: ce.id,
                  url: ce.sourceUrl
                }),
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
              children: [ce.status !== "01" && t.jsxs("div", {
                className: "legal-validity-warning",
                children: [t.jsx(w, {
                  name: "warn",
                  size: 15
                }), t.jsxs("span", {
                  children: [t.jsx("strong", {
                    children: Sr[ce.status] || "官方未标注"
                  }), "　本文件不是已核验的现行依据，引用前请结合行为发生时间和后续沿革核对；「法规核验」页可按具体时点走效力闸。"]
                })]
              }), ce.contentAvailability === "metadata_only" && t.jsxs("div", {
                className: "legal-content-warning",
                children: [t.jsx(w, {
                  name: "warn",
                  size: 15
                }), t.jsxs("span", {
                  children: [t.jsx("strong", {
                    children: "官方仅提供目录元数据"
                  }), "　可按标题、文号和制定机关发现本文件，但当前镜像没有可核验正文，不能据此引用具体条文。请通过「官方来源」另行核验原文。"]
                })]
              }), ce.contentAvailability === "ocr_text" && t.jsxs("div", {
                className: "legal-content-warning",
                children: [t.jsx(w, {
                  name: "warn",
                  size: 15
                }), t.jsxs("span", {
                  children: [t.jsx("strong", {
                    children: "图片 OCR 文本，引用前必须核对原图"
                  }), "　本页文字由本机从官方页面图片识别，可用于检索和定位，但不作为已核验条文证据。请点击「官方来源」逐字核对后再引用。"]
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
                      children: L.bbbs === ce.id || L.highLight ? "当前查看" : L.status ? Sr[L.status] || "查看版本" : "查看版本"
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
          children: "安装本机法规镜像后，可检索法规名称、文号，并阅读原文；全程本机读取，不要求任何第三方账号。"
        }), t.jsxs("div", {
          className: "legal-setup-benefits",
          children: [t.jsxs("span", {
            children: [t.jsx(w, {
              name: "drive",
              size: 14
            }), "本地存储 · 离线查阅"]
          }), t.jsxs("span", {
            children: [t.jsx(w, {
              name: "shield",
              size: 14
            }), "安装经官方哈希链核对"]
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
                children: "正在校验并安装，请保持应用开启"
              }), t.jsx("span", {
                children: "完成后自动进入检索页面"
              })]
            }) : t.jsxs(t.Fragment, {
              children: [t.jsx("strong", {
                children: e.updateBytes ? `下载大小 ${oi(e.updateBytes)}` : "镜像更新需要联网"
              }), t.jsx("span", {
                children: "更新只经现有镜像更新入口，完成后自动启用"
              })]
            })
          }), e.updatePhase === "downloading" && t.jsx("div", {
            className: "legal-setup-progress",
            role: "progressbar",
            "aria-label": "法规镜像下载进度",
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
              children: ne || e.error || "镜像不可用或更新检查失败，请检查本机镜像安装状态后重试。"
            })]
          }), t.jsxs("button", {
            type: "button",
            className: "legal-setup-action",
            onClick: () => void rt(),
            disabled: Ke || !lawApi,
            children: [t.jsx(w, {
              name: Ke ? "refresh" : "download",
              size: 16
            }), pt]
          }), t.jsx("small", {
            children: "更新期间可使用其他功能，返回此页查看进度。"
          })]
        })]
      })
    })]
  });
}
export { LawLibraryView };
