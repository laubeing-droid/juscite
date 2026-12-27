/* P13-W179 课件画布宿主包装模块（mountCourseware）
 * 来源：new-litigation-visualization 3.1.0（内置可视化组件，AGPL-3.0-only）
 *   原文件：plugins/viz-vizRunner/skills/viz-legal-courseware-master/web/studio.html（DOM 骨架、CSS 与画布逻辑）
 *           plugins/viz-vizRunner/skills/viz-legal-courseware-master/web/grid.js（磁吸网格几何原样逻辑）
 * 改动（AGPL-3.0-only，原许可不变）：
 *   - 把 studio.html 的 DOM/CSS 与 grid.js 几何包装为 export function mountCourseware(root, api)；
 *     $/$$ 查询一律限 root 内，事件监听挂 root/window 并在 destroy() 卸载；
 *   - 原 fetch/图片/下载调用全部改走 api 注入回调（open/save/compose/export/download/cancel），
 *     经现认证路由 /api/juscite-viz/courseware/{start,command,status,artifact}；
 *   - 保存异常在 finally 恢复 saving/dirty 标志；同页冲突弹 base/mine/theirs 三栏由律师点选
 *     （resolveConflicts），异页改动自动合并（mergeDeck 纯函数）；不静默覆盖；
 *   - 金额字段（module.amount）经 calc 整数分 parseYuanToCents/centsToYuanString 换算回填，零浮点；
 *   - 不复制品牌资源（头像/favicon），不新建 loader、不新建第二 React/第二库。
 */
import { parseYuanToCents, centsToYuanString } from '../../../../legal/calc/arithmetic.js'

/* ---------- 磁吸网格几何：web/grid.js 原样逻辑（只算几何，不碰 DOM） ---------- */
export const NLVGrid = (() => {

  /* 版面：铺满全屏 / 预留位置（与 grid.py 的 geom 同一套算法）。base 是默认网格，frame 是课件的版面设定 */
  function geom(base, frame) {
    const full = !frame || (frame.mode || "full") === "full";
    const [t, r, b, l] = full ? [base.MY0 ?? base.MY, base.MX0 ?? base.MX, base.MY0 ?? base.MY, base.MX0 ?? base.MX]
                              : [frame.top, frame.right, frame.bottom, frame.left].map(Number);
    return Object.assign({}, base, {
      MX0: base.MX0 ?? base.MX, MY0: base.MY0 ?? base.MY, MX: l, MY: t,
      COL: (base.W - l - r - (base.COLS - 1) * base.GUT) / base.COLS,
      ROW: (base.H - t - b - (base.ROWS - 1) * base.GUT) / base.ROWS,
      BLEED: full ? [0, 0, base.W, base.H] : [l, t, base.W - l - r, base.H - t - b],
    });
  }
  function px(R, m) {
    const g = R.grid;
    if (m.bleed) return (g.BLEED || [0, 0, g.W, g.H]).slice();
    return [g.MX + m.x * (g.COL + g.GUT), g.MY + m.y * (g.ROW + g.GUT),
            m.w * g.COL + (m.w - 1) * g.GUT, m.h * g.ROW + (m.h - 1) * g.GUT];
  }

  function toneOf(R, m) {
    if (m.bleed) return "bare";
    return m.tone || R.types[m.type].tone;
  }

  function overlaps(a, b) {
    return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  }

  function fits(R, m) {
    const g = R.grid, t = R.types[m.type];
    if (!t) return false;
    if (m.x < 0 || m.y < 0 || m.x + m.w > g.COLS || m.y + m.h > g.ROWS) return false;
    if (m.w < t.min[0] || m.h < t.min[1]) return false;
    if (m.h > (t.maxh || g.ROWS)) return false;
    return true;
  }

  function joinable(R, a, b) {
    const fa = R.types[a.type].family, fb = R.types[b.type].family;
    return !!(fa && fa === fb && toneOf(R, a) === toneOf(R, b) && toneOf(R, a) !== "bare"
      && a.join !== false && b.join !== false);
  }

  /* 每个模块哪几条边与邻居连成一组：{id: ["l","r","t","b"] 的子集（按 lrtb 排序）} */
  function fusion(R, mods) {
    const sides = {};
    for (const m of mods) sides[m.id] = new Set();
    for (const a of mods) for (const b of mods) {
      if (a === b || !joinable(R, a, b)) continue;
      if (a.y === b.y && a.h === b.h && a.x + a.w === b.x) { sides[a.id].add("r"); sides[b.id].add("l"); }
      if (a.x === b.x && a.w === b.w && a.y + a.h === b.y) { sides[a.id].add("b"); sides[b.id].add("t"); }
    }
    const out = {};
    for (const k in sides) out[k] = ["l", "r", "t", "b"].filter((s) => sides[k].has(s));
    return out;
  }

  function cardRect(R, m, fused) {
    const g = R.grid;
    let [x, y, w, h] = px(R, m);
    const e = (g.GUT - g.FUSE_GAP) / 2;
    if (fused.includes("l")) { x -= e; w += e; }
    if (fused.includes("r")) { w += e; }
    if (fused.includes("t")) { y -= e; h += e; }
    if (fused.includes("b")) { h += e; }
    return [x, y, w, h];
  }

  /* 四角半径（左上、右上、右下、左下） */
  function corners(fused, outer, inner) {
    const has = (a, b) => fused.includes(a) || fused.includes(b);
    return [has("t", "l") ? inner : outer, has("t", "r") ? inner : outer,
            has("b", "r") ? inner : outer, has("b", "l") ? inner : outer];
  }

  function freeSpot(R, mods, w, h, x0, y0, skip) {
    const g = R.grid;
    const others = mods.filter((m) => m.id !== skip);
    let best = null;
    for (let y = 0; y <= g.ROWS - h; y++) for (let x = 0; x <= g.COLS - w; x++) {
      const c = { x, y, w, h };
      if (others.some((o) => overlaps(c, o))) continue;
      const d = (x - x0) ** 2 + (y - y0) ** 2 * 1.5;
      if (best === null || d < best[0]) best = [d, x, y];
    }
    return best === null ? null : [best[1], best[2]];
  }

  /* 放一个模块：先按要的尺寸找空位，放不下就逐步缩到最小尺寸。返回 [x, y, w, h] 或 null。 */
  function place(R, mods, type, x0, y0, w, h, skip) {
    const t = R.types[type];
    const [mw, mh] = t.min, [dw, dh] = t.default;
    w = w || dw; h = h || dh;
    const tries = [];
    for (let ww = w; ww >= mw; ww--) for (let hh = h; hh >= mh; hh--) tries.push([ww * hh, ww, hh, tries.length]);
    tries.sort((a, b) => b[0] - a[0] || a[3] - b[3]);          /* 与 Python 的稳定排序一致 */
    for (const [, ww, hh] of tries) {
      const s = freeSpot(R, mods, ww, hh, x0 || 0, y0 || 0, skip);
      if (s) return [s[0], s[1], ww, hh];
    }
    return null;
  }

  /* 页面坐标 → 最近的格子（左上角）。 */
  function cellAt(R, X, Y) {
    const g = R.grid;
    return [Math.round((X - g.MX) / (g.COL + g.GUT)), Math.round((Y - g.MY) / (g.ROW + g.GUT))];
  }

  function clampTo(R, m) {
    const g = R.grid;
    return Object.assign({}, m, {
      x: Math.max(0, Math.min(g.COLS - m.w, m.x)),
      y: Math.max(0, Math.min(g.ROWS - m.h, m.y)),
    });
  }

  /* 吸进一组（借 M3E Canvas 的连接件）：卡片拖到同类卡片旁边，就按那一组的高（并排）或宽（上下叠）落下，
   * 落下即连成一组。c 是拖动中的候选（含 type / tone / join）；离 c 最近、在 reach 格以内、放得下的那个位置胜出。
   * 只在编辑器里用：deck.json 里写的是落定后的格子，拼页不需要这一步。 */
  function runSnap(R, mods, c, skip, reach) {
    const t = R.types[c.type];
    if (!t || !t.family) return null;
    reach = reach == null ? 2 : reach;
    const others = mods.filter((m) => m.id !== skip);
    const opts = [];
    for (const n of others) {
      if (!joinable(R, n, c)) continue;
      for (let w = c.w; w >= t.min[0]; w--) {
        opts.push({ x: n.x + n.w, y: n.y, w, h: n.h }, { x: n.x - w, y: n.y, w, h: n.h });
      }
      for (let h = c.h; h >= t.min[1]; h--) {
        opts.push({ x: n.x, y: n.y + n.h, w: n.w, h }, { x: n.x, y: n.y - h, w: n.w, h });
      }
    }
    let best = null;
    for (const o of opts) {
      const cand = Object.assign({}, c, o);
      if (!fits(R, cand) || others.some((m) => overlaps(cand, m))) continue;
      const d = Math.hypot(o.x - c.x, o.y - c.y);
      if (d > reach) continue;
      const score = d - o.w * o.h * 0.001;          /* 同样近时取大的 */
      if (!best || score < best[0]) best = [score, cand];
    }
    return best ? best[1] : null;
  }

  
  return { geom, px, toneOf, overlaps, fits, joinable, fusion, cardRect, corners, freeSpot, place, cellAt, clampTo, runSnap }
})()
const G = NLVGrid
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))

/* ---------- 图标（自绘线稿，24 栅格；源 studio.html） ---------- */
const IC = {
  parts: '<rect x="3.5" y="3.5" width="7" height="7" rx="2"/><rect x="13.5" y="3.5" width="7" height="7" rx="2"/><rect x="3.5" y="13.5" width="7" height="7" rx="2"/><path d="M17 13.5v7M13.5 17h7"/>',
  assets: '<path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H10l2 2h5.5A2.5 2.5 0 0 1 20 9.5v7a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5z"/>',
  tpl: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M3.5 9h17M12 9v10.5"/>',
  frame: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><rect x="7" y="8.5" width="10" height="7" rx="1" stroke-dasharray="2 2"/>',
  help: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10h1M11 10h1M15 10h2M7 14h10"/>',
  undo: '<path d="M9 7 4.5 11.5 9 16"/><path d="M5 11.5h9a5 5 0 0 1 0 10h-2"/>',
  redo: '<path d="m15 7 4.5 4.5L15 16"/><path d="M19 11.5h-9a5 5 0 0 0 0 10h2"/>',
  grid: '<rect x="3.5" y="3.5" width="17" height="17" rx="2"/><path d="M9.2 3.5v17M14.8 3.5v17M3.5 12h17"/>',
  tidy: '<path d="M4 6h16M4 12h10M4 18h6"/><path d="m15 15 2.5 2.5L22 13"/>',
  download: '<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14"/>',
  title: '<path d="M5 6h14M12 6v13"/>',
  text: '<path d="M5 6.5h14M5 10.5h14M5 14.5h14M5 18.5h9"/>',
  bullets: '<path d="M9.5 7h10M9.5 12h10M9.5 17h10"/><rect x="4.5" y="6" width="2" height="2" rx=".5"/><rect x="4.5" y="11" width="2" height="2" rx=".5"/><rect x="4.5" y="16" width="2" height="2" rx=".5"/>',
  stat: '<path d="M4 18.5h16"/><path d="M6.5 15V11M11 15V7M15.5 15v-5.5"/><path d="m16 5 3 0 0 3"/>',
  step: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M8 9.5l1.5-1v7M13 15.5h4"/>',
  quote: '<path d="M6 17c-1-1-1.5-2.3-1.5-4 0-3 2-5.5 5-6.5l.5 1.3c-2 .9-3 2.5-3 4H10v5.2zM14 17c-1-1-1.5-2.3-1.5-4 0-3 2-5.5 5-6.5l.5 1.3c-2 .9-3 2.5-3 4H18v5.2z"/>',
  chart: '<rect x="3.5" y="3.5" width="17" height="17" rx="2.5"/><path d="M8 16.5v-4M12 16.5v-8M16 16.5v-6"/>',
  figure: '<circle cx="6.5" cy="7" r="2.2"/><circle cx="17.5" cy="7" r="2.2"/><circle cx="12" cy="17.5" r="2.2"/><path d="M8.7 7h6.6M7.6 9 11 15.6M16.4 9 13 15.6"/>',
  note: '<path d="M5 9h14M5 13h9"/><path d="M5 17h5" stroke-dasharray="1.5 2"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5"/>',
  trash: '<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  page: '<rect x="3.5" y="5.5" width="17" height="13" rx="2"/>',
  upload: '<path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M5 19.5h14"/>',
  conclusion: '<path d="M6 5v14" stroke-width="2.6"/><path d="M10 9h9M10 14h6"/>',
  more: '<circle cx="6" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="18" cy="12" r="1.4"/>',
  tl: '<path d="M3.5 12h17"/><circle cx="6.5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="17.5" cy="12" r="1.6"/><path d="M6.5 10.4V6.5h4M12 13.6v3.9h5M17.5 10.4V7"/>',
  vs: '<rect x="3.5" y="5" width="6" height="14" rx="1.5"/><rect x="14.5" y="5" width="6" height="14" rx="1.5"/><path d="M9.5 9.5h5M9.5 14.5h5"/>',
  table: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M3.5 9.5h17M3.5 14.5h17M9 9.5v10"/>',
  redraw: '<path d="M4.5 18.5c3-1 4-4.5 7-4.5s3.5 3 8 1.5"/><path d="M15.5 4.5l4 4-7 7h-4v-4z"/>',
  tools: '<path d="M14.5 5.5a4 4 0 0 0-5 5L4 16v4h4l5.5-5.5a4 4 0 0 0 5-5l-2.5 2.5-2.5-.5-.5-2.5z"/>',
  brand: '<rect x="3.5" y="6.5" width="17" height="13" rx="2"/><path d="M9 6.5V5a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 5v1.5M3.5 12h17"/>',
  ai: '<path d="M12 3.5l1.8 4.7 4.7 1.8-4.7 1.8L12 16.5l-1.8-4.7L5.5 10l4.7-1.8z"/><path d="M18.5 15.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/>',
  statute: '<path d="M12 4v15M5 7h14M7.5 7 5 13a2.5 2.5 0 0 0 5 0zM16.5 7 14 13a2.5 2.5 0 0 0 5 0zM8.5 19.5h7"/>',
  holding: '<path d="m13.5 4.5 6 6M11 7l6 6M12.2 5.8l-4.4 4.4M15.8 9.4l-4.4 4.4M10 12l-5.5 5.5M4 20.5h9"/>',
  case: '<path d="M4 7.5A1.5 1.5 0 0 1 5.5 6H10l1.5 1.5h7A1.5 1.5 0 0 1 20 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5z"/><path d="M8 13h8M8 16.5h5"/>',
  issue: '<circle cx="12" cy="12" r="8.5"/><path d="M9.8 9.5a2.3 2.3 0 1 1 3.2 2.1c-.6.3-1 .8-1 1.5v.4M12 16.6v.4"/>',
  risk: '<path d="M12 4.5 20.5 19h-17z"/><path d="M12 10v4M12 16.5v.4"/>',
  evidence: '<path d="M8 4.5h8M6.5 6.5h11a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1V7.5a1 1 0 0 1 1-1z"/><path d="M8.5 11h7M8.5 14h7M8.5 17h4"/>',
  logo: '<rect x="3.5" y="5.5" width="17" height="13" rx="2.5"/><path d="M8 15.5V9l4 4 4-4v6.5"/>',
  profile: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5"/>',
  send: '<path d="M12 19V5M6.5 10.5 12 5l5.5 5.5"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  lib: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="M15.5 15.5L20 20"/>',
  moon: '<path d="M19.5 14.5A7.5 7.5 0 0 1 9.5 4.5a7.5 7.5 0 1 0 10 10z"/>',
  contact: '<path d="M6.5 4.5h3l1.5 4-2 1.2a10 10 0 0 0 5.3 5.3l1.2-2 4 1.5v3a1.5 1.5 0 0 1-1.6 1.5C10.6 18.5 5.5 13.4 5 6.1a1.5 1.5 0 0 1 1.5-1.6z"/>',
}
const icon = (k, extra = '') => `<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" ${extra}>${IC[k] || ''}</svg>`

/* ---------- 状态常量（源 studio.html） ---------- */
const PARTS = [
  ["读图", ["conclusion", "bullets", "stat", "step", "title", "note"]],
  ["依据", ["statute", "holding", "case", "issue", "risk", "evidence"]],
]
const MORE_PARTS = ["text", "quote", "logo", "profile", "contact"]
const SCENES = [
  ["scene-timeline", "figure", "V2 时间轴大师", "案情经过", "V2 · 时效、履约、付款经过", "tl"],
  ["scene-relation", "figure", "V3 法律关系图大师", "法律关系", "V3 · 谁与谁、什么关系", "figure"],
  ["scene-confront", "figure", "V5 庭审对抗图大师", "双方攻防", "V5 · 主张、抗辩、审查", "vs"],
  ["scene-chronicle", "figure", "V4 大事记表大师", "事件脉络", "V4 · 事实与出处", "table"],
  ["scene-data", "chart", "V6 法律图表大师", "类案数据", "V6 · 占几成、判了多少", "chart"],
  ["scene-redraw", "figure", "V1 诉讼可视化重画", "重画的图", "V1 · 手绘、截图、判决", "redraw"],
]
const PART_TIP = { conclusion: "这页要讲的一句话", title: "页标题", text: "一段话", bullets: "三五条", step: "01 02 03", quote: "照录原文", note: "来源、注释",
  statute: "条文 + 出处", holding: "要旨 + 案号", case: "案号、法院、结果", issue: "焦点一、二、三", risk: "风险与提醒", evidence: "名称——证明目的",
  logo: "律所 Logo", profile: "律所 / 律师介绍", contact: "地址电话邮箱",
  stat: "一个数字", chart: "空图表卡", figure: "空图卡" }
const FAMILY_ZH = { text: "正文与要点", stat: "大数字", step: "编号卡", law: "法条与要旨", case: "案例", issue: "争议焦点", risk: "风险提示" }
const HINT = { conclusion: "双击写这一页要讲的一句话", chart: "把 V6 图表拖进来，或让 AI 用 V6 生成", figure: "把图拖进来，或让 AI 生成", title: "双击写标题", text: "双击写一段话",
  bullets: "双击写要点", stat: "双击写数字", step: "双击写这一条", quote: "双击贴原文与出处", note: "双击写注释",
  statute: "双击贴条文原文与出处", holding: "双击贴要旨原文与案号", case: "双击写案号、法院、结果", issue: "双击写争议焦点",
  risk: "双击写风险提示", evidence: "双击列证据", logo: "在「更多 → 律所名片」里上传 Logo", profile: "", contact: "" }
const FIELDS = {
  title: [["level", "级别", "seg", { page: "页标题", cover: "封面", section: "章节" }], ["kicker", "章节编号", "input"], ["text", "标题", "textarea"], ["sub", "副题", "input"]],
  text: [["heading", "小标题", "input"], ["text", "正文", "textarea"]],
  bullets: [["heading", "小标题", "input"], ["items", "要点（一行一条）", "lines"]],
  stat: [["value", "数字", "input"], ["label", "说明", "input"], ["note", "小注", "input"], ["from", "出处图表（可选：本页图表卡 id 或 assets/x.json）", "input"], ["amount", "金额（元，整数分换算，零浮点）", "money"]],
  step: [["heading", "小标题", "input"], ["text", "一句话", "textarea"]],
  quote: [["text", "原文（一字不改）", "textarea"], ["source", "出处（必填）", "input"]],
  note: [["text", "注释", "input"]],
  conclusion: [["text", "一句话结论（这一页要讲的那句话）", "textarea"]],
  chart: [["spec", "V6 图表说明（JSON）", "spec"]],
  figure: [["from", "来自哪个模块", "input"]],
  statute: [["law", "法律名称（如：中华人民共和国民法典）", "input"], ["article", "条款（如：第六百八十条第一款）", "input"], ["text", "条文原文（照录官方文本）", "textarea"]],
  holding: [["text", "裁判要旨原文", "textarea"], ["court", "法院", "input"], ["case_no", "案号", "input"]],
  case: [["case_no", "案号（照判决书写）", "input"], ["court", "法院", "input"], ["cause", "案由", "input"], ["heading", "标题（可选，不写就用案由）", "input"], ["result", "裁判结果", "input"], ["point", "要点", "textarea"]],
  issue: [["heading", "争议焦点", "input"], ["text", "说明", "textarea"]],
  risk: [["heading", "风险", "input"], ["text", "提醒", "textarea"]],
  evidence: [["heading", "小标题（可选）", "input"], ["items", "证据（一行一份：名称——证明目的）", "lines"]],
  logo: [],
  profile: [["who", "介绍谁", "who"]],
  contact: [["who", "谁的联系方式", "who"]],
}
const PV_SERIF = 'font-family:var(--title)'
const PREVIEW = {
  conclusion: `<div class="pv-c"><i></i><b style="${PV_SERIF}">收案六年增长 56%</b></div>`,
  bullets: ["只有 2021 年回落", "近三年每年多百余件", "改判集中在利率"].map((z) => `<div class="pv-li"><i></i>${z}</div>`).join(""),
  stat: `<div class="pv-big" style="${PV_SERIF}">+56%</div><div class="pv-s">2025 年较 2019 年</div>`,
  step: `<div class="pv-no" style="${PV_SERIF}">01</div><div class="pv-t">先固定证据</div><div class="pv-s">催告函、送达凭证</div>`,
  title: `<div class="pv-h" style="${PV_SERIF}">收案逐年增长</div>`,
  note: `<div class="pv-s">来源：某法院公开数据（示例）</div>`,
  statute: `<div class="pv-k">《民法典》第 680 条</div><div class="pv-t2">禁止高利放贷，借款的利率不得违反国家有关规定。</div>`,
  holding: `<div class="pv-t2" style="${PV_SERIF}">服务存在瑕疵的，业主可请求适当减少物业费。</div><div class="pv-s">—— 某区人民法院（虚构）</div>`,
  case: `<div class="pv-s">（2024）示例民初 0000 号</div><div class="pv-t">业主以电梯停运抗辩</div><div class="pv-k">判付物业费，酌减 20%</div>`,
  issue: `<div class="pv-s">焦点一</div><div class="pv-t" style="${PV_SERIF}">约定利率是否超过上限</div>`,
  risk: `<div class="pv-k"><i class="pv-sq"></i>风险提示</div><div class="pv-t2">缺送达凭证，可能被认定未催告。</div>`,
  evidence: [["证据1", "物业服务合同"], ["证据2", "收费备案"], ["证据3", "催告函"]].map(([a, b]) => `<div class="pv-ev"><span>${a}</span>${b}</div>`).join(""),
  text: `<div class="pv-t2">业主举证电梯停运累计 3 个月、报修 11 次未修复，法院认定服务存在实质瑕疵。</div>`,
  quote: `<div class="pv-q" style="${PV_SERIF}">“程序正义是看得见的正义。”</div>`,
  logo: `<div class="pv-logo">某</div><div class="pv-s">律所 Logo</div>`,
  profile: `<div class="pv-t">某某律师事务所</div><div class="pv-s">专注民商事争议解决（示例）</div>`,
  contact: `<div class="pv-s">地址 · 电话 · 邮箱 · 网址</div>`,
  chart: `<div class="pv-s">空图表卡</div>`, figure: `<div class="pv-s">空图卡</div>`,
}
function partPreview(t) { return PREVIEW[t] || `<div class="pv-s">${esc(TYPE_ZH(t) || t)}</div>` }
function TYPE_ZH(t) { return ({ title: '标题', text: '正文', bullets: '要点', stat: '大数字', step: '编号卡', quote: '金句', chart: 'V6 图表', figure: 'V1–V5 图', note: '注释', conclusion: '一句话结论', statute: '法条', holding: '裁判要旨', case: '案例', issue: '争议焦点', risk: '风险提示', evidence: '证据', logo: 'Logo', profile: '介绍', contact: '联系方式' })[t] || t }
function tplThumb(ms, accent) {
  const W = 160, H = 90, mx = W * .07, my = H * .1, gx = W * .018, gy = H * .035, COLS = 12, ROWS = 6;
  const cw = (W - 2 * mx - (COLS - 1) * gx) / COLS, ch = (H - 2 * my - (ROWS - 1) * gy) / ROWS;
  const INK = "#1D1D1F", LINE = "#D9D9DE", FILL = "#F2F2F4", MUTE = "#C7C7CC", ACC = accent || "#991B1B";
  const n = (v) => Math.round(v * 100) / 100;
  const r = (x, y, w, h, fill, rx = 1, ex = "") => `<rect x="${n(x)}" y="${n(y)}" width="${n(Math.max(w, 0))}" height="${n(Math.max(h, 0))}" rx="${rx}" fill="${fill}"${ex}/>`;
  let s = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" aria-hidden="true">`;
  for (const m of ms) {
    let x = mx + m.x * (cw + gx), y = my + m.y * (ch + gy), w = m.w * cw + (m.w - 1) * gx, h = m.h * ch + (m.h - 1) * gy;
    if (m.bleed) { x = 0; y = 0; w = W; h = H; }
    const t = m.type;
    if (t === "title") {
      if (m.level === "cover") s += r(x, y + h * .35, w * .62, H * .07, INK, 1.2) + r(x, y + h * .35 + H * .11, w * .36, H * .035, MUTE);
      else if (m.level === "section") s += r(x, y + h * .4, w * .42, H * .065, INK, 1.2);
      else s += r(x, y + h * .22, Math.min(w * .46, W * .4), H * .052, INK);
      continue;
    }
    if (t === "conclusion") { s += r(x, y + h * .36, 1.6, H * .05, ACC, 0) + r(x + 4, y + h * .4, w * .5, H * .035, INK, 1, ' opacity=".75"'); continue; }
    if (t === "note") { s += r(x, y + h * .45, w * .3, H * .025, MUTE); continue; }
    if (t === "logo") { s += r(x, y + h * .2, h * .55, h * .55, INK, 1.5); continue; }
    if (t === "contact") { for (let k = 0; k < 3; k++) s += r(x + k * w * .22, y + h * .45, w * .16, H * .022, MUTE); continue; }
    if (t !== "quote") s += r(x, y, w, h, FILL, 2.5);
    const px = x + w * .12, py = y + h * .16, pw = w * .76, ph = h * .68;
    if (t === "chart") {
      const k0 = 5, bw = pw / (k0 * 1.6);
      for (let k = 0; k < k0; k++) { const bh = ph * (.35 + .13 * k); s += r(px + k * bw * 1.6, py + ph - bh, bw, bh, k === k0 - 1 ? ACC : MUTE, .6); }
    } else if (t === "figure") {
      const fr = String(m.from || "");
      if (fr.includes("V2")) {
        const cy = py + ph * .5;
        s += `<line x1="${n(px)}" y1="${n(cy)}" x2="${n(px + pw)}" y2="${n(cy)}" stroke="${MUTE}" stroke-width="1"/>`;
        for (let k = 0; k < 5; k++) {
          const cx = px + pw * k / 4;
          s += `<circle cx="${n(cx)}" cy="${n(cy)}" r="1.7" fill="${k === 3 ? ACC : "#fff"}" stroke="${k === 3 ? ACC : "#AEAEB2"}" stroke-width=".8"/>`;
          s += r(cx - pw * .07, cy + (k % 2 ? -ph * .32 : ph * .14), pw * .14, ph * .12, MUTE, .8);
        }
      } else if (fr.includes("V5")) {
        for (let k = 0; k < 3; k++) { const yy = py + k * ph * .34;
          s += r(px, yy, pw * .42, ph * .24, "#fff", 1, ` stroke="${MUTE}" stroke-width=".7"`) + r(px + pw * .58, yy, pw * .42, ph * .24, "#fff", 1, ` stroke="${MUTE}" stroke-width=".7"`); }
      } else if (fr.includes("V4")) {
        for (let k = 0; k < 5; k++) { const yy = py + k * ph * .22; s += r(px, yy, pw * .2, ph * .08, MUTE, .6) + r(px + pw * .28, yy, pw * .66, ph * .08, LINE, .6); }
      } else {
        const P = [[px + pw * .15, py + ph * .25], [px + pw * .85, py + ph * .25], [px + pw * .5, py + ph * .8], [px + pw * .5, py + ph * .3]];
        for (const [a, b] of [[0, 2], [1, 2], [0, 3], [1, 3]]) s += `<line x1="${n(P[a][0])}" y1="${n(P[a][1])}" x2="${n(P[b][0])}" y2="${n(P[b][1])}" stroke="${MUTE}" stroke-width=".8"/>`;
        P.slice(0, 3).forEach(([cx, cy], k) => { s += r(cx - pw * .1, cy - ph * .08, pw * .2, ph * .16, "#fff", 1.2, ` stroke="${k === 2 ? ACC : "#AEAEB2"}" stroke-width=".8"`); });
      }
    } else if (t === "stat") {
      s += r(px, py + ph * .1, pw * .5, ph * .34, ACC) + r(px, py + ph * .6, pw * .7, ph * .12, MUTE);
    } else if (["bullets", "issue", "step", "evidence", "profile", "text"].includes(t)) {
      const rows = h > H * .2 ? 3 : 2;
      for (let k = 0; k < rows; k++) {
        const yy = py + k * ph / rows + ph * .08;
        if (t === "bullets" || t === "evidence") s += r(px, yy, 2.2, 2.2, ACC, 0) + r(px + 5, yy + .2, pw * (.8 - .12 * (k % 2)), 1.8, MUTE, .9);
        else if (k === 0 && (t === "issue" || t === "step")) s += r(px, yy, pw * .25, 2.6, ACC);
        else s += r(px, yy, pw * (.85 - .15 * (k % 2)), 1.8, MUTE, .9);
      }
    } else if (["statute", "holding", "case", "risk"].includes(t)) {
      s += r(px, py, pw * .38, 2.4, t === "case" ? INK : ACC);
      for (let k = 0; k < 2; k++) s += r(px, py + ph * (.38 + k * .28), pw * (.9 - .25 * k), 1.8, MUTE, .9);
    } else if (t === "quote") {
      s += `<text x="${n(x + w * .08)}" y="${n(y + h * .42)}" font-size="${n(h * .3)}" fill="${ACC}" font-family="serif">“</text>`;
      s += r(x + w * .2, y + h * .4, w * .6, H * .05, INK) + r(x + w * .2, y + h * .58, w * .35, H * .03, MUTE);
    }
  }
  return s + "</svg>";
}

/* ---------- 源 studio.html 的 CSS（选择器已限定在 .viz-courseware 宿主容器内） ---------- */
const SCOPED_CSS = "\n.viz-courseware, .viz-courseware[data-style=\"奇川风\"] {\n  --acc:#991B1B; --accC:#F7EAEA; --onAccC:#7A1414;\n  --bg:#ECEEF1; --panel:#FFFFFF; --tone:#F3F4F6; --tone2:#E9ECEF; --line:#D6DAE0;\n  --ink:#1F2933; --ink2:#6B7280; --ink3:#9CA3AF;\n  --rs:10px; --rm:16px; --rl:24px; --pill:999px;\n}\n.viz-courseware[data-style=\"歸藏风\"] {\n  --acc:#002FA7; --accC:#E8EDF8; --onAccC:#00227A;\n  --bg:#EDEDEB; --panel:#FAFAF8; --tone:#F2F2F0; --tone2:#E8E8E6; --line:#E0E0E0;\n  --ink:#333333; --ink2:#737373; --ink3:#BDBDBD;\n  --rs:0px; --rm:0px; --rl:0px; --pill:0px;\n}\n.viz-courseware * { box-sizing:border-box }\n.viz-courseware, .viz-courseware { margin:0; height:100%; background:var(--bg); color:var(--ink);\n  font:14px/1.5 \"PingFang SC\",\"Microsoft YaHei\",\"Noto Sans CJK SC\",\"Noto Sans SC\",\"Helvetica Neue\",Arial,sans-serif; }\n.viz-courseware button { font:inherit; color:inherit; border:0; background:none; cursor:pointer; }\n.viz-courseware input, .viz-courseware textarea, .viz-courseware select { font:inherit; color:var(--ink); }\n.viz-courseware svg.i { width:20px; height:20px; flex:none; }\n.viz-courseware .app { --rw:64px; --sw:264px; --iw:288px; display:grid; grid-template-columns:var(--rw) var(--sw) minmax(0,1fr) var(--iw); grid-template-rows:minmax(0,100vh); height:100vh; }\n\n/* 左侧导轨 */\n.viz-courseware .rail { display:flex; flex-direction:column; align-items:center; gap:6px; padding:14px 0; }\n.viz-courseware .logo { width:44px; height:44px; border-radius:var(--rm); background:var(--acc); color:#fff; display:grid; place-items:center;\n  font-weight:700; font-size:15px; margin-bottom:12px; }\n.viz-courseware .rbtn { width:56px; display:flex; flex-direction:column; align-items:center; gap:2px; font-size:12px; color:var(--ink2); padding:4px 0; }\n.viz-courseware .rbtn .pill { width:52px; height:32px; border-radius:var(--pill); display:grid; place-items:center; transition:background .2s; }\n.viz-courseware .rbtn:hover .pill { background:var(--tone2); }\n.viz-courseware .rbtn.on { color:var(--ink); font-weight:600; }\n.viz-courseware .rbtn.on .pill { background:var(--accC); color:var(--onAccC); }\n.viz-courseware .rail .grow { flex:1; }\n\n/* 左面板 */\n.viz-courseware .side { background:var(--panel); border-radius:var(--rl); margin:10px 0; padding:16px 14px; overflow:auto; }\n.viz-courseware .side h3 { font-size:15px; margin:2px 4px 12px; }\n.viz-courseware .sec { display:flex; align-items:center; gap:8px; font-size:12px; color:var(--ink2); margin:16px 4px 8px; letter-spacing:.04em; }\n.viz-courseware .sec::after { content:\"\"; flex:1; height:1px; background:var(--line); }\n.viz-courseware .tiles { display:grid; grid-template-columns:1fr 1fr; gap:8px; }\n.viz-courseware .tile { background:var(--tone); border-radius:var(--rm); padding:14px 8px 10px; display:flex; flex-direction:column; align-items:center; gap:6px;\n  font-size:12.5px; color:var(--ink); user-select:none; touch-action:none; cursor:grab; transition:background .15s, transform .15s; }\n.viz-courseware .tile:hover { background:var(--accC); color:var(--onAccC); }\n.viz-courseware .tile:active { transform:scale(.97); }\n.viz-courseware .tile small { color:var(--ink2); font-size:11px; margin-top:-4px; }\n.viz-courseware .asset { display:flex; gap:10px; align-items:center; background:var(--tone); border-radius:var(--rm); padding:10px 12px; margin-bottom:8px;\n  cursor:grab; user-select:none; touch-action:none; }\n.viz-courseware .asset:hover { background:var(--accC); }\n.viz-courseware .asset .ic { width:36px; height:36px; border-radius:var(--rs); background:var(--panel); display:grid; place-items:center; color:var(--acc); flex:none; }\n.viz-courseware .asset b { display:block; font-weight:500; font-size:13px; line-height:1.35; }\n.viz-courseware .asset span { font-size:11.5px; color:var(--ink2); }\n.viz-courseware .asset.bad { opacity:.55; }\n.viz-courseware .drop { border:1.5px dashed var(--line); border-radius:var(--rm); padding:14px; text-align:center; color:var(--ink2); font-size:12.5px; margin-top:8px; }\n.viz-courseware .drop.hot { border-color:var(--acc); color:var(--acc); background:var(--accC); }\n.viz-courseware .tpls { display:grid; grid-template-columns:1fr 1fr; gap:10px; }\n.viz-courseware .tpl { background:var(--tone); border-radius:var(--rm); padding:8px; text-align:center; font-size:12px; cursor:pointer; }\n.viz-courseware .tpl:hover { background:var(--accC); color:var(--onAccC); }\n.viz-courseware .mini { position:relative; aspect-ratio:16/9; background:var(--panel); border-radius:calc(var(--rs) * .6); margin-bottom:6px; overflow:hidden; }\n.viz-courseware .mini i { position:absolute; background:var(--tone2); border-radius:calc(var(--rs) * .35); }\n.viz-courseware .mini i.bare { background:none; border-bottom:2px solid var(--ink3); border-radius:0; }\n.viz-courseware .mini i.chart, .viz-courseware .mini i.figure { background:var(--panel); outline:1px solid var(--line); }\n.viz-courseware .mini i.accent { background:var(--acc); }\n\n/* 中间舞台 */\n.viz-courseware .main { display:flex; flex-direction:column; min-width:0; min-height:0; padding:10px 14px; gap:10px; }   /* min-height:0：放大后页面在中间这一块里滚动，不把整个界面撑高 */\n.viz-courseware .bar { display:flex; align-items:center; gap:10px; min-width:0; }\n.viz-courseware .group { display:flex; align-items:center; gap:2px; background:var(--panel); border-radius:var(--pill); padding:4px; }\n.viz-courseware .ib { white-space:nowrap; flex:none; height:36px; min-width:36px; padding:0 10px; border-radius:var(--pill); display:inline-flex; align-items:center; justify-content:center; gap:6px; font-size:13px; }\n.viz-courseware .ib:hover { background:var(--tone2); }\n.viz-courseware .ib.on { background:var(--accC); color:var(--onAccC); }\n.viz-courseware .ib[disabled] { opacity:.35; pointer-events:none; }\n.viz-courseware .ib.primary { background:var(--acc); color:#fff; padding:0 18px; }\n.viz-courseware .ib.primary:hover { filter:brightness(1.1); }\n.viz-courseware .title-in { border:0; background:transparent; font-size:16px; font-weight:600; padding:6px 10px; border-radius:var(--rs); min-width:120px; max-width:300px; }\n.viz-courseware .title-in:hover, .viz-courseware .title-in:focus { background:var(--panel); outline:none; }\n.viz-courseware .spacer { flex:1; }\n.viz-courseware .status { font-size:12px; color:var(--ink2); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; min-width:0; }\n.viz-courseware .stagebox { flex:1; min-height:0; position:relative; display:flex; }\n.viz-courseware .stagewrap { flex:1; min-width:0; min-height:0; display:grid; place-items:start; position:relative; overflow:auto; }\n/* 缩放按钮浮在画面右下角，不占顶栏（顶栏在 1366 宽的笔记本上已经满了） */\n.viz-courseware .zoombar { position:absolute; right:6px; bottom:4px; display:flex; align-items:center; gap:2px; padding:3px; border-radius:var(--pill);\n  background:color-mix(in srgb, var(--panel) 92%, transparent); box-shadow:0 1px 2px rgba(0,0,0,.08), 0 4px 14px rgba(0,0,0,.08); z-index:20; }\n.viz-courseware .zoombar .ib { height:28px; min-width:28px; padding:0 6px; justify-content:center; font-size:12px; }\n.viz-courseware .zoombar #zoomFit { min-width:48px; font-variant-numeric:tabular-nums; }\n.viz-courseware .stagewrap.zoomed { cursor:default; }\n.viz-courseware .stage { margin:auto; position:relative; background:#fff; box-shadow:0 1px 2px rgba(0,0,0,.06), 0 8px 28px rgba(0,0,0,.07); border-radius:calc(var(--rs) * .6); overflow:hidden; }\n.viz-courseware #svgHost, .viz-courseware #svgHost svg { position:absolute; inset:0; width:100%; height:100%; display:block; }\n.viz-courseware #overlay { position:absolute; inset:0; }\n.viz-courseware #backdrop { position:absolute; inset:0; width:100%; height:100%; object-fit:fill; pointer-events:none; mix-blend-mode:multiply; opacity:.55; }\n.viz-courseware #reserve { position:absolute; inset:0; pointer-events:none; }\n.viz-courseware #reserve i { position:absolute; background:repeating-linear-gradient(135deg, rgba(120,120,120,.10) 0 6px, transparent 6px 12px); }\n.viz-courseware #reserve b { position:absolute; border:1px dashed rgba(120,120,120,.55); }\n.viz-courseware .insets { display:grid; grid-template-columns:repeat(2, 1fr); gap:6px 10px; }\n.viz-courseware .insets .field { margin:0; display:flex; align-items:center; gap:8px; } .viz-courseware .insets .field label { margin:0; flex:none; } .viz-courseware .insets input { text-align:center; padding:7px 4px; }\n.viz-courseware .gridlines { position:absolute; inset:0; pointer-events:none; opacity:0; transition:opacity .2s; }\n.viz-courseware .gridlines.on { opacity:1; }\n.viz-courseware .gridlines i { position:absolute; background:color-mix(in srgb, var(--acc) 6%, transparent); outline:1px dashed color-mix(in srgb, var(--acc) 22%, transparent); }\n.viz-courseware .mod { position:absolute; cursor:grab; touch-action:none; }\n.viz-courseware .mod:hover { outline:1.5px solid color-mix(in srgb, var(--acc) 45%, transparent); outline-offset:2px; }\n.viz-courseware .mod.sel { outline:2px solid var(--acc); outline-offset:2px; }\n.viz-courseware .anc { position:absolute; border:1.5px dashed var(--acc); border-radius:6px; cursor:pointer; background:transparent; transition:background .12s; z-index:5; }\n.viz-courseware .anc:hover { background:color-mix(in srgb, var(--acc) 12%, transparent); }\n.viz-courseware .anc.on, .viz-courseware .anc.pick { border-style:solid; background:color-mix(in srgb, var(--acc) 14%, transparent); }\n.viz-courseware .anc b { position:absolute; right:-9px; top:-9px; width:18px; height:18px; border-radius:50%; background:#1F2933; color:#fff; font:700 11px/18px var(--sans, sans-serif); text-align:center; }\n.viz-courseware .pinrow { display:flex; align-items:center; gap:8px; padding:5px 0; }\n.viz-courseware .pinrow .n { flex:none; width:20px; height:20px; border-radius:50%; background:#1F2933; color:#fff; font-weight:700; font-size:12px; line-height:20px; text-align:center; }\n.viz-courseware .pinrow .l { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }\n.viz-courseware .pinrow button { border:0; background:var(--tone); border-radius:8px; width:26px; height:26px; cursor:pointer; }\n.viz-courseware .mod .chip { position:absolute; left:0; top:-26px; height:22px; padding:0 8px; border-radius:var(--pill); background:var(--acc); color:#fff;\n  font-size:11.5px; display:none; align-items:center; gap:4px; white-space:nowrap; pointer-events:none; }\n.viz-courseware .mod:hover .chip, .viz-courseware .mod.sel .chip { display:inline-flex; }\n.viz-courseware .mod .hint { position:absolute; inset:0; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:6px;\n  color:var(--ink2); font-size:13px; pointer-events:none; text-align:center; padding:8px; }\n.viz-courseware .mod .hint svg { width:28px; height:28px; color:var(--ink3); }\n.viz-courseware .mod .dot { position:absolute; right:-6px; top:-6px; width:14px; height:14px; border-radius:50%; background:#B42318; border:2px solid #fff; }\n.viz-courseware .mod .dot.warn { background:#B7791F; }\n.viz-courseware .h { position:absolute; width:14px; height:14px; background:#fff; border:2px solid var(--acc); border-radius:50%; display:none; z-index:2; }\n.viz-courseware .mod.sel .h { display:block; }\n.viz-courseware .h.e { right:-9px; top:calc(50% - 7px); cursor:ew-resize; } .viz-courseware .h.w { left:-9px; top:calc(50% - 7px); cursor:ew-resize; }\n.viz-courseware .h.s { bottom:-9px; left:calc(50% - 7px); cursor:ns-resize; } .viz-courseware .h.n { top:-9px; left:calc(50% - 7px); cursor:ns-resize; }\n.viz-courseware .h.se { right:-9px; bottom:-9px; cursor:nwse-resize; }\n.viz-courseware .ghost { position:absolute; pointer-events:none; background:color-mix(in srgb, var(--acc) 12%, transparent);\n  outline:2px dashed var(--acc); outline-offset:-2px;\n  transition:left .26s cubic-bezier(.34,1.56,.64,1), top .26s cubic-bezier(.34,1.56,.64,1), width .26s cubic-bezier(.34,1.56,.64,1), height .26s cubic-bezier(.34,1.56,.64,1), border-radius .2s; }\n.viz-courseware .ghost.bad { background:rgba(180,35,24,.08); outline-color:#B42318; }\n.viz-courseware .ghost.fill { background:color-mix(in srgb, var(--acc) 18%, transparent); outline-style:solid; }\n.viz-courseware .peer { position:absolute; pointer-events:none; outline:2px solid color-mix(in srgb, var(--acc) 55%, transparent); outline-offset:-2px;\n  transition:border-radius .2s; }\n.viz-courseware .gchip.bad { background:#B42318; }\n.viz-courseware .guide { position:absolute; pointer-events:none; background:var(--acc); opacity:.75; z-index:6; }\n.viz-courseware .peer.push { outline:2px dashed var(--acc); outline-offset:-2px; background:color-mix(in srgb, var(--acc) 8%, transparent); }\n.viz-courseware .gchip { position:absolute; pointer-events:none; background:var(--ink); color:#fff; font-size:12px; padding:3px 10px; border-radius:var(--pill); white-space:nowrap; transform:translate(-50%,-130%); }\n/* 手感（借 M3E：按下微缩、拖起带一点重量的跟随、系统要求少动效时全关） */\n.viz-courseware .mod { transition:transform .12s cubic-bezier(.2,0,0,1); }\n.viz-courseware .mod:active { transform:scale(.985); }\n.viz-courseware .mod.locked::after { content:\"\"; position:absolute; right:8px; bottom:8px; width:10px; height:10px; border-radius:3px; border:2px solid var(--muted, #9CA3AF); }\n.viz-courseware .lift { transition:left .08s cubic-bezier(.2,0,0,1), top .08s cubic-bezier(.2,0,0,1), width .2s, height .2s; }\n@media (prefers-reduced-motion: reduce) { .viz-courseware .mod, .viz-courseware .lift { transition:none; } .viz-courseware .mod:active { transform:none; } }\n.viz-courseware .lift { position:fixed; z-index:50; pointer-events:none; border-radius:var(--rm); background:color-mix(in srgb, var(--panel) 82%, transparent); color:var(--ink);\n  box-shadow:0 10px 30px rgba(0,0,0,.18), 0 2px 6px rgba(0,0,0,.08); display:flex; align-items:center; justify-content:center; gap:8px;\n  font-size:13px; transform:scale(1.02); opacity:.94; border:1.5px solid var(--acc); }\n.viz-courseware .hidebody { opacity:.12; transition:opacity .15s; }\n\n/* 底部页面条 */\n.viz-courseware .film { display:flex; gap:10px; align-items:center; overflow-x:auto; padding:6px 2px 4px; min-height:104px; }\n.viz-courseware .thumb { position:relative; flex:none; width:144px; cursor:pointer; user-select:none; }\n.viz-courseware .thumb .pic { width:144px; height:81px; border-radius:calc(var(--rs) * .6); background:#fff; overflow:hidden; outline:2px solid transparent; outline-offset:2px; }\n.viz-courseware .thumb .pic img { width:100%; height:100%; display:block; }\n.viz-courseware .thumb.on .pic { outline-color:var(--acc); }\n.viz-courseware .thumb .no { position:absolute; left:6px; bottom:6px; font-size:11px; background:rgba(255,255,255,.9); border-radius:var(--pill); padding:0 6px; color:var(--ink2); }\n.viz-courseware .thumb .bad { position:absolute; right:6px; top:6px; width:10px; height:10px; border-radius:50%; background:#B42318; }\n.viz-courseware .thumb .tools { position:absolute; right:4px; bottom:4px; display:none; gap:2px; }\n.viz-courseware .thumb:hover .tools { display:flex; }\n.viz-courseware .thumb .tools button { width:24px; height:24px; border-radius:var(--pill); background:rgba(255,255,255,.95); display:grid; place-items:center; }\n.viz-courseware .thumb .tools svg { width:15px; height:15px; }\n.viz-courseware .thumb.dragover .pic { outline-color:var(--ink3); outline-style:dashed; }\n.viz-courseware .addpage { flex:none; width:81px; height:81px; border-radius:var(--rm); background:var(--panel); display:grid; place-items:center; color:var(--acc); }\n.viz-courseware .addpage:hover { background:var(--accC); }\n\n/* 右侧属性 */\n.viz-courseware .insp { background:var(--panel); border-radius:var(--rl); margin:10px 10px 10px 0; padding:14px; overflow:auto; }\n.viz-courseware .ihead { display:flex; align-items:center; gap:8px; background:var(--accC); color:var(--onAccC); border-radius:var(--pill); padding:6px 6px 6px 14px; font-weight:600; }\n.viz-courseware .ihead .spacer { flex:1; }\n.viz-courseware .ihead button { width:32px; height:32px; border-radius:var(--pill); display:grid; place-items:center; }\n.viz-courseware .ihead button:hover { background:rgba(255,255,255,.6); }\n.viz-courseware .field { margin:10px 2px; }\n.viz-courseware .field label { display:block; font-size:12px; color:var(--ink2); margin-bottom:4px; }\n.viz-courseware .field input, .viz-courseware .field textarea, .viz-courseware .field select { width:100%; border:0; background:var(--tone); border-radius:var(--rs); padding:9px 12px; resize:vertical; }\n.viz-courseware .field input:focus, .viz-courseware .field textarea:focus { outline:2px solid var(--acc); background:var(--panel); }\n.viz-courseware .field textarea.code { font:12px/1.45 ui-monospace,Menlo,Consolas,monospace; min-height:160px; }\n.viz-courseware .chips { display:flex; flex-wrap:wrap; gap:6px; }\n.viz-courseware .c { height:32px; padding:0 12px; border-radius:var(--pill); background:var(--tone); font-size:12.5px; display:inline-flex; align-items:center; gap:4px; }\n.viz-courseware .c:hover { background:var(--tone2); }\n.viz-courseware .c.on { background:var(--accC); color:var(--onAccC); font-weight:600; }\n.viz-courseware .c[disabled] { opacity:.4; pointer-events:none; }\n.viz-courseware .sz { display:grid; grid-template-columns:auto 1fr auto 1fr; gap:6px 8px; align-items:center; font-size:12.5px; color:var(--ink2); }\n.viz-courseware .step { display:flex; align-items:center; background:var(--tone); border-radius:var(--pill); }\n.viz-courseware .step button { width:30px; height:30px; border-radius:var(--pill); }\n.viz-courseware .step button:hover { background:var(--tone2); }\n.viz-courseware .step span { flex:1; text-align:center; color:var(--ink); font-weight:600; }\n.viz-courseware .msg { font-size:12.5px; border-radius:var(--rs); padding:8px 10px; margin:6px 0; line-height:1.5; }\n.viz-courseware .msg.p { background:#FDECEA; color:#8A1C14; }\n.viz-courseware .msg.w { background:#FDF3E1; color:#7A4A06; }\n.viz-courseware .msg.n { background:var(--tone); color:var(--ink2); }\n.viz-courseware .toggle { display:flex; align-items:center; justify-content:space-between; gap:8px; font-size:13px; margin:10px 2px; }\n.viz-courseware .sw { width:46px; height:28px; border-radius:var(--pill); background:var(--tone2); position:relative; transition:background .2s; flex:none; }\n.viz-courseware .sw::after { content:\"\"; position:absolute; left:4px; top:4px; width:20px; height:20px; border-radius:var(--pill); background:#fff; box-shadow:0 1px 2px rgba(0,0,0,.2); transition:left .2s; }\n.viz-courseware .sw.on { background:var(--acc); } .viz-courseware .sw.on::after { left:22px; }\n.viz-courseware .parked { display:flex; flex-wrap:wrap; gap:6px; }\n.viz-courseware .parked .c { cursor:grab; touch-action:none; }\n.viz-courseware .ai-wait { position:absolute; inset:0; display:flex; align-items:center; justify-content:center; gap:6px; font-size:13px; font-weight:600;\n  color:var(--onAccC); background:color-mix(in srgb, var(--accC) 78%, transparent); pointer-events:none;\n  background-image:linear-gradient(100deg, transparent 30%, rgba(255,255,255,.55) 50%, transparent 70%); background-size:220% 100%;\n  animation:shimmer 1.6s linear infinite; }\n@keyframes shimmer { from { background-position:120% 0 } to { background-position:-120% 0 } }\n.viz-courseware .thumb .aib { position:absolute; left:6px; top:6px; font-size:10.5px; background:var(--acc); color:#fff; border-radius:var(--pill); padding:0 6px; }\n.viz-courseware .ib.ai { background:var(--accC); color:var(--onAccC); font-weight:600; }\n.viz-courseware .ib.ai:hover { filter:brightness(.97); }\n.viz-courseware .aibox { background:var(--accC); border-radius:var(--rm); padding:10px; margin:8px 0; }\n.viz-courseware .aibox textarea { width:100%; border:0; border-radius:var(--rs); padding:8px 10px; min-height:64px; resize:vertical; background:var(--panel); }\n.viz-courseware .aibox .row { display:flex; gap:6px; flex-wrap:wrap; margin-top:8px; align-items:center; }\n.viz-courseware .aibox .row .c { background:var(--panel); }\n.viz-courseware .aibox .row .c.on { background:var(--acc); color:#fff; }\n.viz-courseware .aibox .go { margin-left:auto; height:32px; padding:0 14px; border-radius:var(--pill); background:var(--acc); color:#fff; font-size:12.5px; }\n.viz-courseware .req { display:flex; gap:8px; align-items:flex-start; font-size:12.5px; padding:8px 10px; border-radius:var(--rs); background:var(--tone); margin:6px 0; }\n.viz-courseware .req b { font-weight:600; } .viz-courseware .req .st { margin-left:auto; flex:none; font-size:11.5px; border-radius:var(--pill); padding:1px 8px; background:var(--panel); }\n.viz-courseware .req .st.pending, .viz-courseware .req .st.working { background:var(--acc); color:#fff; }\n.viz-courseware .req .st.failed { background:#FDECEA; color:#8A1C14; }\n.viz-courseware .req button.c { flex:none; white-space:nowrap; }   /* 窄栏里「取消」原来折成两行竖排 */\n.viz-courseware .brandlogo { height:72px; border-radius:var(--rm); background:var(--tone); display:flex; align-items:center; justify-content:center; overflow:hidden; margin-bottom:8px; }\n.viz-courseware .brandlogo img { max-height:56px; max-width:90%; }\n.viz-courseware .lawyer { background:var(--tone); border-radius:var(--rm); padding:6px 10px; margin:8px 0; }\n.viz-courseware .lawyer summary { cursor:pointer; font-weight:600; padding:4px 0; }\n.viz-courseware .lawyer .field input, .viz-courseware .lawyer .field textarea { background:var(--panel); }\n.viz-courseware .toast { position:fixed; left:50%; bottom:24px; transform:translateX(-50%); background:var(--ink); color:#fff; padding:10px 18px; border-radius:var(--pill);\n  font-size:13px; opacity:0; transition:opacity .2s; pointer-events:none; z-index:60; max-width:70vw; }\n.viz-courseware .toast.on { opacity:1; }\n/* 悬停看出处：浮在光标旁，不挡鼠标 */\n.viz-courseware .provtip { position:fixed; z-index:60; max-width:340px; pointer-events:none; background:var(--panel); color:var(--ink); border-radius:var(--rs);\n  box-shadow:0 2px 6px rgba(0,0,0,.10), 0 10px 28px rgba(0,0,0,.14); padding:10px 12px; font-size:12.5px; line-height:1.55; }\n.viz-courseware .provtip b, .viz-courseware .prov b { display:block; font-weight:600; }\n.viz-courseware .provtip span, .viz-courseware .prov span { display:block; color:var(--ink2); }\n.viz-courseware .provtip q, .viz-courseware .prov q { display:block; margin-top:4px; padding-left:8px; border-left:2px solid var(--acc); quotes:\"「\" \"」\"; }\n.viz-courseware .provlist { display:flex; flex-direction:column; gap:8px; max-height:320px; overflow:auto; }\n.viz-courseware .prov { font-size:12.5px; line-height:1.5; background:var(--tone); border-radius:var(--rs); padding:8px 10px; }\n.viz-courseware .pop { position:absolute; z-index:40; background:var(--panel); border-radius:var(--rl); padding:14px; box-shadow:0 12px 40px rgba(0,0,0,.18); width:420px; }\n.viz-courseware .sr { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0 0 0 0); }\n.viz-courseware kbd { font:11px ui-monospace,monospace; background:var(--tone); border-radius:4px; padding:1px 5px; }\n.viz-courseware .title-in { flex:0 1 auto; min-width:60px; }\n@media (max-width: 1500px) {\n  .viz-courseware .app { --rw:64px; --sw:236px; --iw:272px; }\n  .viz-courseware .rbtn { width:52px; } .viz-courseware .rbtn .pill { width:46px; }\n  .viz-courseware .tile { padding:10px 6px 8px; } .viz-courseware .tile small { display:none; }\n  .viz-courseware .ib { padding:0 8px; } .viz-courseware .ib.primary { padding:0 12px; }\n  .viz-courseware .bar .status { display:none; }\n  .viz-courseware .main { padding:10px 10px; }\n}\n@media (max-width: 1280px) {\n  .viz-courseware .app { --rw:60px; --sw:200px; --iw:248px; }\n  .viz-courseware #gridBtn, .viz-courseware #tidyBtn { font-size:0; gap:0; } .viz-courseware #gridBtn svg, .viz-courseware #tidyBtn svg { font-size:14px; }\n}\n\n.viz-courseware.noside .app { grid-template-columns:var(--rw) 0 minmax(0,1fr) var(--iw); }\n.viz-courseware.noside .side { display:none; }\n.viz-courseware .rail { grid-column:1; } .viz-courseware .side { grid-column:2; } .viz-courseware .main { grid-column:3; } .viz-courseware .insp { grid-column:4; }   /* 收起左栏时各栏不串位 */\n@media (max-width:1380px) { .viz-courseware #gridBtn, .viz-courseware #tidyBtn, .viz-courseware #aiBtn { font-size:0; gap:0; padding:0 9px; } .viz-courseware #gridBtn svg, .viz-courseware #tidyBtn svg, .viz-courseware #aiBtn svg { font-size:14px; } .viz-courseware .bar .status { display:none; } .viz-courseware #styleSeg .ib { padding:0 8px; } }\n.viz-courseware .bar { overflow:hidden; }\n.viz-courseware .bar .group, .viz-courseware .bar .ib { flex:none; }\n.viz-courseware .title-in { flex:1 1 120px; min-width:80px; }\n.viz-courseware .ib.ai { background:var(--panel); color:var(--ink); font-weight:600; }\n.viz-courseware .ib.ai svg.i { color:var(--acc); }\n.viz-courseware .emptypage { position:absolute; inset:0; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:10px; }\n.viz-courseware .emptypage b { font-size:20px; } .viz-courseware .emptypage span { color:var(--ink2); font-size:13px; }\n.viz-courseware .emptypage .scns { display:grid; grid-template-columns:repeat(3, 150px); gap:10px; margin-top:8px; }\n.viz-courseware .scn { display:flex; flex-direction:column; align-items:center; gap:6px; padding:16px 8px; border-radius:var(--rm); background:var(--tone); font-size:13.5px; }\n.viz-courseware .scn:hover { background:var(--panel); box-shadow:0 0 0 1.5px var(--line), 0 4px 12px rgba(0,0,0,.06); }\n.viz-courseware .scn svg.i { color:var(--acc); }\n/* ---------- 0.7 协调：画布是主角，四周安静；红色只给主操作与当前选中；说明退成轻提示 ---------- */\n.viz-courseware .rail { gap:2px; padding:12px 0; }\n.viz-courseware .logo { width:40px; height:40px; margin-bottom:14px; }\n.viz-courseware .rbtn { width:56px; font-size:11.5px; gap:3px; padding:5px 0; }\n.viz-courseware .rbtn .pill { width:42px; height:30px; }\n.viz-courseware .rbtn.on .pill { background:var(--panel); color:var(--acc); box-shadow:0 1px 2px rgba(0,0,0,.08); }\n.viz-courseware .side { padding:14px 12px 18px; }\n.viz-courseware .side h3 { font-size:16px; margin:2px 4px 4px; }\n.viz-courseware .msg.n { background:none; padding:0 4px; margin:2px 0 10px; font-size:12px; line-height:1.55; color:var(--ink2); }\n.viz-courseware .aibox .msg.n, .viz-courseware .insp .msg.n { padding:0 2px; }\n.viz-courseware .sec { margin:18px 4px 8px; }\n.viz-courseware .tile, .viz-courseware .tpl, .viz-courseware .asset { transition:background .15s, box-shadow .15s, transform .15s; }\n.viz-courseware .tile:hover, .viz-courseware .tpl:hover, .viz-courseware .asset:hover { background:var(--panel); color:var(--ink); box-shadow:0 0 0 1.5px var(--line), 0 4px 12px rgba(0,0,0,.06); }\n.viz-courseware .tile svg.i { color:var(--ink2); }\n.viz-courseware .tile:hover svg.i { color:var(--acc); }\n.viz-courseware .c.on, .viz-courseware .ib.on { background:var(--panel); color:var(--acc); font-weight:600; box-shadow:inset 0 0 0 1.5px var(--acc); }\n.viz-courseware .aibox { background:var(--tone); }\n.viz-courseware .aibox .row .c.on { background:var(--panel); color:var(--acc); box-shadow:inset 0 0 0 1.5px var(--acc); }\n.viz-courseware .ihead { background:var(--tone); color:var(--ink); }\n.viz-courseware .ihead svg.i { color:var(--acc); }\n.viz-courseware .mini { box-shadow:0 0 0 1px var(--line); }\n.viz-courseware .mini i.chart, .viz-courseware .mini i.figure { outline:none; background:color-mix(in srgb, var(--acc) 13%, var(--panel)); }\n.viz-courseware .mini i.conclusion { background:none; border-left:3px solid var(--ink); border-radius:0; }\n.viz-courseware .bar { gap:8px; }\n.viz-courseware .title-in { flex:1 1 180px; max-width:360px; min-width:140px; }\n.viz-courseware .main { padding:10px 12px; gap:8px; }\n.viz-courseware .film { min-height:92px; gap:8px; }\n.viz-courseware .thumb, .viz-courseware .thumb .pic { width:128px; } .viz-courseware .thumb .pic { height:72px; }\n.viz-courseware .insp { padding:14px 12px; }\n.viz-courseware .drop { margin-top:4px; }\n\n/* ===================================================================================\n   0.9 · 界面改版：与新诉讼可视化的整体界面同一套视觉语言（作者定的，2026-10-27）\n   像一张安静的白纸：几乎没有颜色，靠灰度与留白分层；品牌名用宋体；主按钮是黑的。\n   深红只留在课件页面（内容）里，界面上一处都不用。有深色模式：跟随系统，也能手动切换。\n   这一段只覆盖视觉，不动结构：上面各条布局规则（含缩放、滚动）原样生效。\n   =================================================================================== */\n.viz-courseware {\n  --w-bg:#FFFFFF; --w-side:#F7F7F8; --w-hover:#EFEFF1; --w-sel:#E9E9EC; --w-line:#ECECEF; --w-line2:#DCDCE0;\n  --w-ink:#1D1D1F; --w-ink2:#48484D; --w-mute:#86868B; --w-faint:#B4B4B9; --w-solid:#1D1D1F; --w-on:#FFFFFF;\n  --w-pop:0 12px 40px rgba(0,0,0,.10), 0 1px 3px rgba(0,0,0,.06);\n  --sans:-apple-system,BlinkMacSystemFont,\"PingFang SC\",\"Segoe UI\",\"Microsoft YaHei UI\",\"Noto Sans CJK SC\",sans-serif;\n  --song:\"Source Han Serif SC\",\"Noto Serif CJK SC\",\"Songti SC\",\"STSong\",\"SimSun\",serif;\n  color-scheme:light;\n}\n@media (prefers-color-scheme: dark) { .viz-courseware:not([data-theme=\"light\"]) {\n  --w-bg:#18181A; --w-side:#1E1E21; --w-hover:#26262A; --w-sel:#2C2C30; --w-line:#2A2A2E; --w-line2:#3A3A3F;\n  --w-ink:#EDEDF0; --w-ink2:#C4C4C9; --w-mute:#8E8E94; --w-faint:#5E5E64; --w-solid:#EDEDF0; --w-on:#18181A;\n  --w-pop:0 12px 40px rgba(0,0,0,.5); color-scheme:dark;\n} }\n.viz-courseware[data-theme=\"dark\"] {\n  --w-bg:#18181A; --w-side:#1E1E21; --w-hover:#26262A; --w-sel:#2C2C30; --w-line:#2A2A2E; --w-line2:#3A3A3F;\n  --w-ink:#EDEDF0; --w-ink2:#C4C4C9; --w-mute:#8E8E94; --w-faint:#5E5E64; --w-solid:#EDEDF0; --w-on:#18181A;\n  --w-pop:0 12px 40px rgba(0,0,0,.5); color-scheme:dark;\n}\n/* 旧变量全部接到中性灰上：界面不随课件风格适配改造，也不再有红 */\n.viz-courseware[data-style] {\n  --acc:var(--w-solid); --accC:var(--w-sel); --onAccC:var(--w-ink);\n  --bg:var(--w-bg); --panel:var(--w-bg); --tone:var(--w-side); --tone2:var(--w-hover); --line:var(--w-line2);\n  --ink:var(--w-ink); --ink2:var(--w-mute); --ink3:var(--w-faint);\n  --rs:8px; --rm:10px; --rl:10px; --pill:8px;\n}\n.viz-courseware, .viz-courseware { background:var(--w-bg); color:var(--w-ink); font:400 13px/1.65 var(--sans); letter-spacing:.01em; -webkit-font-smoothing:antialiased; }\n.viz-courseware :focus-visible { outline:1.5px solid var(--w-ink); outline-offset:2px; }\n.viz-courseware svg.i { width:16px; height:16px; stroke-width:1.4; }\n/* 画布上的纸永远是白的：选框、吸附线、手柄一律用近黑，深色模式下也看得见 */\n.viz-courseware .stage { --acc:#1D1D1F; background:#fff; box-shadow:none; outline:1px solid var(--w-line2); border-radius:2px; }\n\n/* 导轨与左栏：一整条浅灰侧栏，细线分开 */\n.viz-courseware .rail { background:var(--w-side); gap:2px; padding:14px 0 12px; }\n.viz-courseware .logo { width:auto; height:auto; background:none; border-radius:0; color:var(--w-ink); font-family:var(--sans); font-weight:600;\n  font-size:15px; letter-spacing:.04em; margin:2px 0 16px; }\n.viz-courseware .rbtn { width:56px; color:var(--w-mute); font-size:11.5px; gap:3px; padding:4px 0; }\n.viz-courseware .rbtn .pill { width:40px; height:30px; border-radius:8px; }\n.viz-courseware .rbtn:hover { color:var(--w-ink); } .viz-courseware .rbtn:hover .pill { background:var(--w-hover); }\n.viz-courseware .rbtn.on { color:var(--w-ink); font-weight:400; }\n.viz-courseware .rbtn.on .pill { background:var(--w-sel); color:var(--w-ink); box-shadow:none; }\n.viz-courseware .side { background:var(--w-side); margin:0; border-radius:0; border-right:1px solid var(--w-line); padding:16px 12px 18px; }\n.viz-courseware .side h3 { font-size:15px; font-weight:500; margin:2px 4px 6px; letter-spacing:.02em; }\n.viz-courseware .sec { font-size:12px; color:var(--w-mute); letter-spacing:0; margin:20px 4px 8px; }\n.viz-courseware .sec::after { background:var(--w-line); }\n.viz-courseware .tile, .viz-courseware .tpl, .viz-courseware .asset, .viz-courseware .scn { background:transparent; border:1px solid var(--w-line2); border-radius:10px; box-shadow:none; color:var(--w-ink); }\n.viz-courseware .tile:hover, .viz-courseware .tpl:hover, .viz-courseware .asset:hover, .viz-courseware .scn:hover { background:transparent; color:var(--w-ink); border-color:var(--w-mute); box-shadow:none; }\n.viz-courseware .tile svg.i, .viz-courseware .tile:hover svg.i, .viz-courseware .scn svg.i { color:var(--w-ink2); }\n.viz-courseware .asset .ic { background:var(--w-bg); color:var(--w-ink2); border:1px solid var(--w-line); border-radius:8px; }\n.viz-courseware .asset span, .viz-courseware .tile small { color:var(--w-mute); }\n.viz-courseware .drop { border:1px dashed var(--w-line2); border-radius:10px; color:var(--w-mute); }\n.viz-courseware .drop.hot { border-color:var(--w-ink); color:var(--w-ink); background:var(--w-hover); }\n.viz-courseware .mini { background:var(--w-bg); box-shadow:0 0 0 1px var(--w-line); border-radius:4px; }\n.viz-courseware .mini i { background:var(--w-sel); }\n.viz-courseware .mini i.chart, .viz-courseware .mini i.figure { background:var(--w-hover); outline:1px solid var(--w-line2); }\n.viz-courseware .mini i.accent { background:var(--w-ink2); }\n.viz-courseware .mini i.conclusion { border-left:2px solid var(--w-ink2); }\n\n/* 中间：白底，工具栏不再是浮着的胶囊 */\n.viz-courseware .main { background:var(--w-bg); padding:10px 14px; gap:8px; }\n.viz-courseware .group { background:transparent; border-radius:8px; padding:0; gap:2px; }\n.viz-courseware .ib { height:30px; min-width:30px; border-radius:8px; color:var(--w-ink2); font-size:13px; }\n.viz-courseware .ib:hover { background:var(--w-hover); color:var(--w-ink); }\n.viz-courseware .ib.on { background:var(--w-sel); color:var(--w-ink); font-weight:400; box-shadow:none; }\n.viz-courseware .ib.primary { background:var(--w-solid); color:var(--w-on); padding:0 16px; }\n.viz-courseware .ib.primary:hover { background:var(--w-solid); color:var(--w-on); filter:none; opacity:.88; }\n.viz-courseware .ib.ai { background:transparent; color:var(--w-ink); font-weight:400; border:1px solid var(--w-line2); }\n.viz-courseware .ib.ai:hover { background:transparent; border-color:var(--w-mute); filter:none; }\n.viz-courseware .ib.ai svg.i { color:var(--w-ink2); }\n.viz-courseware #styleSeg { background:var(--w-side); border-radius:8px; padding:2px; gap:0; }\n.viz-courseware #styleSeg .ib { height:26px; padding:0 10px; border-radius:6px; font-size:12px; color:var(--w-mute); }\n.viz-courseware #styleSeg .ib:hover { background:transparent; color:var(--w-ink); }\n.viz-courseware #styleSeg .ib.on { background:var(--w-bg); color:var(--w-ink); box-shadow:0 1px 2px rgba(0,0,0,.08); }\n.viz-courseware .title-in { font-size:15px; font-weight:500; letter-spacing:.02em; border-radius:8px; color:var(--w-ink); }\n.viz-courseware .title-in:hover, .viz-courseware .title-in:focus { background:var(--w-hover); }\n.viz-courseware .status { color:var(--w-mute); }\n.viz-courseware .zoombar { background:var(--w-bg); border:1px solid var(--w-line); box-shadow:var(--w-pop); border-radius:8px; }\n.viz-courseware .zoombar .ib { border-radius:6px; }\n.viz-courseware .film { border-top:1px solid var(--w-line); padding-top:10px; }\n.viz-courseware .thumb .pic { outline:1px solid var(--w-line2); outline-offset:0; border-radius:3px; }\n.viz-courseware .thumb.on .pic { outline:1.5px solid var(--w-ink); outline-offset:2px; }\n.viz-courseware .thumb .no { background:rgba(255,255,255,.92); color:#86868B; border-radius:4px; }\n.viz-courseware .thumb .bad { background:var(--w-ink); }\n.viz-courseware .thumb .tools button { border-radius:6px; }\n.viz-courseware .thumb .aib { background:var(--w-solid); color:var(--w-on); border-radius:4px; }\n.viz-courseware .addpage { background:transparent; border:1px dashed var(--w-line2); border-radius:8px; color:var(--w-mute); }\n.viz-courseware .addpage:hover { background:transparent; border-color:var(--w-mute); color:var(--w-ink); }\n.viz-courseware .emptypage b { font-family:var(--sans); font-weight:600; font-size:19px; letter-spacing:.02em; color:#1D1D1F; }\n.viz-courseware .emptypage span { color:#86868B; }\n.viz-courseware .scn { padding:16px 8px; font-size:13px; }\n\n/* 画布上的手柄与提示：近黑，不用红 */\n.viz-courseware .mod .chip { background:#1D1D1F; color:#fff; border-radius:6px; }\n.viz-courseware .mod .dot { background:#1D1D1F; border-color:#fff; }\n.viz-courseware .mod .dot.warn { background:#86868B; }\n.viz-courseware .ghost.bad { background:rgba(0,0,0,.04); outline-color:#86868B; }\n.viz-courseware .gchip, .viz-courseware .gchip.bad { background:#1D1D1F; color:#fff; border-radius:6px; }\n.viz-courseware .lift { border:1px solid var(--w-line2); border-radius:10px; box-shadow:var(--w-pop); background:var(--w-bg); }\n\n/* 右栏：白底，细线分开 */\n.viz-courseware .insp { background:var(--w-bg); margin:0; border-radius:0; border-left:1px solid var(--w-line); padding:16px 14px; }\n.viz-courseware .ihead { background:transparent; color:var(--w-ink); border-radius:0; padding:2px 0 10px; border-bottom:1px solid var(--w-line); font-weight:500; }\n.viz-courseware .ihead svg.i { color:var(--w-ink2); }\n.viz-courseware .ihead button { border-radius:8px; } .viz-courseware .ihead button:hover { background:var(--w-hover); }\n.viz-courseware .field label { color:var(--w-mute); }\n.viz-courseware .field input, .viz-courseware .field textarea, .viz-courseware .field select { background:var(--w-bg); border:1px solid var(--w-line2); border-radius:8px; color:var(--w-ink); }\n.viz-courseware .field input:focus, .viz-courseware .field textarea:focus, .viz-courseware .field select:focus { outline:none; border-color:var(--w-mute); background:var(--w-bg); }\n.viz-courseware .c { height:28px; padding:0 12px; border-radius:999px; background:transparent; border:1px solid var(--w-line2); color:var(--w-ink2); font-size:12px; }\n.viz-courseware .c:hover { background:transparent; border-color:var(--w-mute); color:var(--w-ink); }\n.viz-courseware .c.on, .viz-courseware .aibox .row .c.on { background:var(--w-solid); color:var(--w-on); border-color:var(--w-solid); font-weight:400; box-shadow:none; }\n.viz-courseware .step { background:transparent; border:1px solid var(--w-line2); border-radius:8px; }\n.viz-courseware .step button { border-radius:6px; } .viz-courseware .step span { font-weight:500; }\n.viz-courseware .msg { border-radius:8px; }\n.viz-courseware .msg.p { background:var(--w-hover); color:var(--w-ink); }\n.viz-courseware .msg.w { background:var(--w-side); color:var(--w-ink2); }\n.viz-courseware .msg.n { color:var(--w-mute); }\n.viz-courseware .sw { background:var(--w-line2); } .viz-courseware .sw.on { background:var(--w-solid); }\n.viz-courseware .sw::after { background:#fff; } .viz-courseware .sw.on::after { background:var(--w-on); }\n.viz-courseware .aibox { background:transparent; border:1px dashed var(--w-line2); border-radius:10px; }\n.viz-courseware .aibox textarea { background:var(--w-bg); border:1px solid var(--w-line2); border-radius:8px; color:var(--w-ink); }\n.viz-courseware .aibox .row .c { background:transparent; }\n.viz-courseware .aibox .go { background:var(--w-solid); color:var(--w-on); border-radius:8px; }\n.viz-courseware .req { background:var(--w-side); border-radius:8px; }\n.viz-courseware .req .st { background:var(--w-bg); border:1px solid var(--w-line2); }\n.viz-courseware .req .st.pending, .viz-courseware .req .st.working { background:var(--w-solid); color:var(--w-on); border-color:var(--w-solid); }\n.viz-courseware .req .st.failed { background:var(--w-hover); color:var(--w-ink); }\n.viz-courseware .ai-wait { color:#1D1D1F; background-color:rgba(255,255,255,.72); }\n.viz-courseware .brandlogo, .viz-courseware .lawyer, .viz-courseware .prov, .viz-courseware kbd, .viz-courseware .pinrow button { background:var(--w-side); }\n.viz-courseware .toast { background:var(--w-solid); color:var(--w-on); border-radius:8px; }\n.viz-courseware .provtip, .viz-courseware .pop { background:var(--w-bg); color:var(--w-ink); border:1px solid var(--w-line); border-radius:10px; box-shadow:var(--w-pop); }\n.viz-courseware .provtip q, .viz-courseware .prov q { border-left:2px solid var(--w-line2); }\n.viz-courseware .pinrow .n, .viz-courseware .anc b { background:#1D1D1F; color:#fff; }\n\n/* ===================================================================================\n   0.9 · 版面（安静的对话式布局）：左边一条侧栏（品牌、入口、页面），中间只有这一页，\n   底下一个输入框交给 AI；工具抽屉只在点开时出现，右栏只在选中卡片时出现。\n   不常用的（网格、整理、风格切换）收进顶栏的「⋯」。\n   =================================================================================== */\n.viz-courseware .app { --rw:244px; --sw:304px; --iw:0px; }\n@media (max-width:1500px) { .viz-courseware .app { --rw:228px; --sw:292px; } }\n@media (max-width:1280px) { .viz-courseware .app { --rw:212px; --sw:280px; } }\n.viz-courseware.insp-on .app { --iw:300px; }\n@media (max-width:1280px) { .viz-courseware.insp-on .app { --iw:272px; } }\n.viz-courseware:not(.insp-on) .insp { display:none; }\n.viz-courseware .stash { display:none !important; }\n\n/* 侧栏 */\n.viz-courseware .rail { align-items:stretch; gap:1px; padding:12px 10px 10px; overflow:hidden; border-right:1px solid var(--w-line); }\n.viz-courseware .logo { text-align:left; padding:6px 10px 18px; margin:0; font-size:16px; white-space:nowrap; }\n.viz-courseware .rail .rbtn { flex-direction:row; width:100%; height:34px; padding:0 10px; gap:10px; border-radius:8px; font-size:13px;\n  color:var(--w-ink); justify-content:flex-start; flex:none; }\n.viz-courseware .rail .rbtn .pill { width:16px; height:16px; background:none; border-radius:0; color:var(--w-ink2); display:grid; place-items:center; flex:none; }\n.viz-courseware .rail .rbtn:hover { background:var(--w-hover); }\n.viz-courseware .rail .rbtn:hover .pill, .viz-courseware .rail .rbtn.on .pill { background:none; color:var(--w-ink); }\n.viz-courseware .rail .rbtn.on { background:var(--w-sel); font-weight:400; }\n.viz-courseware.noside .rail .rbtn.on { background:none; }\n.viz-courseware.noside .rail .rbtn.on:hover { background:var(--w-hover); }\n.viz-courseware .rail .newpage { margin-bottom:6px; }\n.viz-courseware .rail .newpage .pill.plus { width:16px; height:16px; border-radius:50%; background:var(--w-solid); color:var(--w-on); }\n.viz-courseware .rail .newpage .pill.plus svg.i { width:10px; height:10px; stroke-width:2.2; }\n.viz-courseware .sbsec { font-size:12px; color:var(--w-mute); padding:18px 10px 6px; flex:none; }\n.viz-courseware .rail .film { flex:1 1 auto; min-height:0; flex-direction:column; align-items:stretch; overflow-y:auto; overflow-x:hidden;\n  padding:2px 2px 8px; gap:10px; border-top:0; }\n.viz-courseware .rail .thumb { width:100%; display:flex; align-items:flex-start; gap:8px; }\n.viz-courseware .rail .thumb .no { position:static; background:none; padding:0; width:16px; flex:none; text-align:right; font-size:11px; color:var(--w-mute); margin-top:1px; }\n.viz-courseware .rail .thumb.on .no { color:var(--w-ink); font-weight:600; }\n/* 选中页：整行铺一层浅灰底、缩略图本身不加外框（外框会被滚动区的右边裁掉一截，作者 10-28 指出） */\n.viz-courseware .rail .thumb { padding:5px 6px 5px 2px; border-radius:8px; transition:background .12s; }\n.viz-courseware .rail .thumb:hover { background:var(--w-hover); }\n.viz-courseware .rail .thumb.on { background:var(--w-sel); }\n.viz-courseware .rail .thumb.on .pic { outline:1px solid var(--w-line2); outline-offset:0; }\n.viz-courseware .rail .thumb .pic { width:auto; flex:1; height:auto; aspect-ratio:16/9; }\n.viz-courseware .rail .thumb .aib { left:30px; }\n.viz-courseware .rail .addpage { display:none; }\n.viz-courseware .sbfoot { display:flex; align-items:center; gap:4px; border-top:1px solid var(--w-line); padding-top:8px; margin-top:4px; flex:none; }\n.viz-courseware .sbfoot .rbtn { flex:1 1 auto; width:auto; color:var(--w-ink2); }\n.viz-courseware .sbfoot .ib { color:var(--w-mute); }\n\n/* 工具抽屉（选图、排法、说明、适配、导出、更多） */\n.viz-courseware .side { background:var(--w-bg); border-right:1px solid var(--w-line); position:relative; padding:18px 16px 20px; }\n.viz-courseware .dclose { position:absolute; right:10px; top:12px; width:28px; height:28px; border-radius:8px; display:grid; place-items:center; color:var(--w-mute); z-index:2; }\n.viz-courseware .dclose:hover { background:var(--w-hover); color:var(--w-ink); }\n\n/* 顶栏：标题、这一页的检查、撤销与「⋯」、导出 */\n.viz-courseware .main { padding:6px 22px 14px; gap:6px; }\n.viz-courseware .bar { height:46px; gap:6px; }\n.viz-courseware .title-in { flex:0 1 auto; max-width:420px; min-width:120px; }\n.viz-courseware .pchk { flex:none; height:24px; padding:0 10px; border:1px solid var(--w-line2); border-radius:999px; font-size:12px; color:var(--w-ink2); white-space:nowrap; }\n.viz-courseware .pchk:hover { border-color:var(--w-mute); color:var(--w-ink); }\n.viz-courseware .pchk.ok { border-color:var(--w-line); color:var(--w-mute); }\n.viz-courseware .bar .group { gap:0; }\n.viz-courseware .bar .group .ib { color:var(--w-mute); }\n.viz-courseware .bar .group .ib:hover { color:var(--w-ink); }\n.viz-courseware #exportBtn { height:30px; padding:0 16px; margin-left:6px; }\n\n/* 画布：缩放按钮平时淡一些，鼠标过来再显出来 */\n.viz-courseware .zoombar { box-shadow:none; border:1px solid var(--w-line); opacity:.55; transition:opacity .15s; }\n.viz-courseware .stagebox:hover .zoombar { opacity:1; }\n\n/* 底部输入框（交给 AI） */\n.viz-courseware .composer { flex:none; display:flex; flex-direction:column; align-items:center; gap:6px; padding:2px 0 0; }\n.viz-courseware .composer:empty { display:none; }\n.viz-courseware .composer .req { width:min(680px, 100%); margin:0; }\n.viz-courseware .cbox { width:min(680px, 100%); border:1px solid var(--w-line2); border-radius:12px; background:var(--w-bg); padding:6px 8px 8px 14px; }\n.viz-courseware .cbox:focus-within { border-color:var(--w-mute); }\n.viz-courseware .ckinds { display:flex; gap:2px; margin:0 0 2px -6px; }\n.viz-courseware .ck { font-size:12px; color:var(--w-mute); padding:1px 8px; border-radius:6px; }\n.viz-courseware .ck:hover { color:var(--w-ink); }\n.viz-courseware .ck.on { background:var(--w-side); color:var(--w-ink); }\n.viz-courseware .crow { display:flex; align-items:flex-end; gap:8px; }\n.viz-courseware .crow textarea { flex:1; border:0; outline:0; resize:none; background:transparent; color:var(--w-ink); font:inherit; line-height:1.6;\n  padding:3px 0; min-height:28px; max-height:120px; }\n.viz-courseware .crow textarea::placeholder { color:var(--w-mute); }\n.viz-courseware .crow .go { flex:none; width:30px; height:30px; border-radius:8px; background:var(--w-solid); color:var(--w-on); display:grid; place-items:center; }\n.viz-courseware .crow .go:hover { opacity:.88; }\n\n/* 「⋯」菜单与小弹层 */\n.viz-courseware .pop:has(.menu) { padding:6px; }\n.viz-courseware .menu button { display:flex; align-items:center; gap:10px; width:100%; padding:6px 10px; border-radius:6px; font-size:13px; color:var(--w-ink); text-align:left; }\n.viz-courseware .menu button:hover { background:var(--w-hover); }\n.viz-courseware .menu button span { flex:1; }\n.viz-courseware .menu button.cur { color:var(--w-ink); }\n.viz-courseware .menu svg.i { color:var(--w-ink2); }\n.viz-courseware .menu kbd { background:none; color:var(--w-mute); }\n.viz-courseware .msep { height:1px; background:var(--w-line); margin:4px 6px; }\n.viz-courseware .mlabel { font-size:11.5px; color:var(--w-mute); padding:6px 10px 2px; }\n\n/* 细节：少一根线、少一圈框 */\n.viz-courseware .logo { display:block; }\n/* 品牌：作者头像 + 产品名「法律课件大师」，一行、无衬线（作者 10-28 定：操作界面不用宋体，侧栏不再放「新诉讼可视化」字标） */\n.viz-courseware .logo.bmark { display:flex; align-items:center; gap:10px; padding:6px 10px 20px; font-weight:400; }\n.viz-courseware .bm-av { width:28px; height:28px; border-radius:50%; flex:none; display:block; background:#fff;\n  box-shadow:0 0 0 1px var(--w-line); }\n.viz-courseware .bm-txt { display:flex; align-items:center; min-width:0; line-height:1; }\n.viz-courseware .bm-name { font-family:var(--sans); font-size:14.5px; font-weight:600; letter-spacing:.02em; color:var(--w-ink); white-space:nowrap; }\n.viz-courseware .rail .thumb .no { order:-1; }\n.viz-courseware .sec::after { display:none; }\n.viz-courseware .sec { margin:18px 4px 6px; }\n.viz-courseware .mod.sel { outline-width:1.5px; }\n.viz-courseware .h { width:10px; height:10px; border-width:1.5px; }\n.viz-courseware .h.e { right:-7px; top:calc(50% - 5px); } .viz-courseware .h.w { left:-7px; top:calc(50% - 5px); }\n.viz-courseware .h.s { bottom:-7px; left:calc(50% - 5px); } .viz-courseware .h.n { top:-7px; left:calc(50% - 5px); }\n.viz-courseware .h.se { right:-7px; bottom:-7px; }\n\n/* 0.9.0 · 图表库、缩略图、卡片样张（缪律师：示意图要有极简的高级感，不要灰块拼线框、小图标挤一堆） */\n.viz-courseware { --title:\"方正小标宋简体\",\"FZXiaoBiaoSong-B05S\",\"华文中宋\",\"STZhongsong\",\"思源宋体 SemiBold\",\"Source Han Serif SC SemiBold\",\"Noto Serif CJK SC SemiBold\",\"思源宋体\",\"Source Han Serif SC\",\"Noto Serif CJK SC\",serif; }\n.viz-courseware .app { --sw:340px; }\n@media (max-width:1500px) { .viz-courseware .app { --sw:328px; } }\n@media (max-width:1280px) { .viz-courseware .app { --sw:300px; } }\n.viz-courseware .rail .rbtn .rcount { margin-left:auto; font-size:11px; color:var(--w-mute); }\n.viz-courseware .side .msg.n { color:var(--w-mute); }\n.viz-courseware .side .sec { font-size:11.5px; color:var(--w-mute); margin:20px 2px 10px; }\n/* 版式、场景缩略图：16:9 的小页面 */\n.viz-courseware .tpls { gap:16px 12px; }\n.viz-courseware .tpl { background:none !important; border:0 !important; padding:0; text-align:left; font-size:12.5px; color:var(--w-ink); box-shadow:none !important; }\n.viz-courseware .tpl .th, .viz-courseware .tile.pv .pvb.th { aspect-ratio:16/9; background:#fff; border:1px solid var(--w-line2); border-radius:9px; overflow:hidden; line-height:0;\n  transition:border-color .15s, box-shadow .15s; }\n.viz-courseware .tpl .th svg, .viz-courseware .tile.pv .pvb.th svg { width:100%; height:100%; display:block; }\n.viz-courseware .tpl span { display:block; margin-top:7px; line-height:1.35; }\n.viz-courseware .tpl:hover .th, .viz-courseware .tile.pv:hover .pvb { border-color:var(--w-mute); }\n.viz-courseware .tpl:active .th, .viz-courseware .tile.pv:active .pvb { box-shadow:0 0 0 1px var(--w-ink); border-color:var(--w-ink); }\n/* 卡片样张 */\n.viz-courseware .tiles.pv { grid-template-columns:1fr 1fr; gap:16px 12px; }\n.viz-courseware .tile.pv { background:none !important; border:0 !important; box-shadow:none !important; padding:0; display:block; text-align:left; transform:none !important; }\n.viz-courseware .tile.pv .pvb { height:88px; border:1px solid var(--w-line2); border-radius:9px; background:#F5F5F7; padding:11px 12px; color:#1D1D1F;\n  display:flex; flex-direction:column; justify-content:center; overflow:hidden; line-height:1.4; transition:border-color .15s, box-shadow .15s; }\n.viz-courseware .tile.pv[data-part=\"conclusion\"] .pvb, .viz-courseware .tile.pv[data-part=\"stat\"] .pvb, .viz-courseware .tile.pv[data-part=\"title\"] .pvb, .viz-courseware .tile.pv[data-part=\"note\"] .pvb, .viz-courseware .tile.pv[data-part=\"quote\"] .pvb, .viz-courseware .tile.pv[data-part=\"logo\"] .pvb, .viz-courseware .tile.pv[data-part=\"contact\"] .pvb { background:#fff; }\n.viz-courseware .tile.pv .pvl { margin-top:7px; line-height:1.35; }\n.viz-courseware .tiles.pv > .tile { min-width:0; }\n.viz-courseware .tile.pv .pvb.th { height:auto; padding:0; background:#fff; display:block; }\n.viz-courseware .pvb .pv-s { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }\n.viz-courseware .pvb .pv-c b { white-space:nowrap; }\n.viz-courseware .tile.pv .pvl span { font-size:12.5px; color:var(--w-ink); }\n.viz-courseware .tile.pv .pvl small { display:block; font-size:11.5px; color:var(--w-mute); margin-top:1px; }\n.viz-courseware .pvb .pv-c { display:flex; align-items:center; gap:8px; } .viz-courseware .pvb .pv-c i { width:2px; height:20px; background:var(--pacc); flex:none; }\n.viz-courseware .pvb .pv-c b { font-weight:400; font-size:14px; line-height:1.3; }\n.viz-courseware .pvb .pv-li { display:flex; align-items:center; gap:6px; font-size:10.5px; color:#3A3A3C; margin:2px 0; white-space:nowrap; }\n.viz-courseware .pvb .pv-li i { width:4px; height:4px; background:var(--pacc); flex:none; }\n.viz-courseware .pvb .pv-big { font-size:30px; line-height:1; letter-spacing:-.01em; }\n.viz-courseware .pvb .pv-no { font-size:18px; line-height:1; color:var(--pacc); }\n.viz-courseware .pvb .pv-h { font-size:17px; line-height:1.25; }\n.viz-courseware .pvb .pv-t { font-size:11px; margin-top:4px; } .viz-courseware .pvb .pv-t2 { font-size:10.5px; line-height:1.5; color:#3A3A3C; margin-top:3px; }\n.viz-courseware .pvb .pv-s { font-size:9.5px; color:#8E8E93; margin-top:4px; } .viz-courseware .pvb .pv-k { font-size:9.5px; color:var(--pacc); margin-top:3px; display:flex; align-items:center; gap:5px; }\n.viz-courseware .pvb .pv-sq { width:5px; height:5px; background:var(--pacc); display:inline-block; }\n.viz-courseware .pvb .pv-ev { display:flex; gap:8px; font-size:10px; margin:2px 0; } .viz-courseware .pvb .pv-ev span { color:var(--pacc); width:30px; flex:none; }\n.viz-courseware .pvb .pv-q { font-size:13px; line-height:1.45; }\n.viz-courseware .pvb .pv-logo { width:26px; height:26px; border-radius:6px; background:#1D1D1F; color:#fff; display:grid; place-items:center; font-size:13px; }\n/* 图表库：盖住画布的一整页 */\n.viz-courseware .libsheet { position:fixed; top:0; bottom:0; left:var(--rw); right:0; z-index:40; background:var(--w-bg); overflow-y:auto; display:none; }\n.viz-courseware.libon:not(.noside) .libsheet { display:block; }\n.viz-courseware.libon .side { display:none; }\n.viz-courseware .libsheet .dclose { position:fixed; right:22px; top:16px; }\n.viz-courseware .lbody { max-width:1320px; margin:0 auto; padding:34px 40px 60px; }\n.viz-courseware .lh1 { font-family:var(--sans); font-size:26px; font-weight:600; line-height:1.25; color:var(--w-ink); letter-spacing:.01em; }\n.viz-courseware .lsub { color:var(--w-mute); font-size:13px; margin-top:8px; max-width:860px; }\n.viz-courseware .lsearch { margin-top:22px; height:42px; max-width:620px; border-radius:12px; background:var(--w-side); display:flex; align-items:center; gap:10px; padding:0 14px; color:var(--w-mute); border:1px solid transparent; }\n.viz-courseware .lsearch:focus-within { border-color:var(--w-line2); background:var(--w-bg); }\n.viz-courseware .lsearch input { flex:1; border:0; outline:0; background:transparent; font:inherit; font-size:14px; color:var(--w-ink); }\n.viz-courseware .lsearch input::placeholder { color:var(--w-mute); }\n.viz-courseware .ltabs { display:flex; align-items:flex-end; gap:22px; margin-top:22px; border-bottom:1px solid var(--w-line); flex-wrap:wrap; }\n.viz-courseware .ltabs button { padding:0 0 10px; font-size:13.5px; color:var(--w-mute); border-bottom:1.5px solid transparent; margin-bottom:-1px; }\n.viz-courseware .ltabs button:hover { color:var(--w-ink); } .viz-courseware .ltabs button.on { color:var(--w-ink); border-bottom-color:var(--w-ink); }\n.viz-courseware .ltabs select { margin-left:auto; margin-bottom:6px; border:0; background:transparent; color:var(--w-ink2); font:inherit; font-size:13px; cursor:pointer; }\n.viz-courseware .lcount { color:var(--w-mute); font-size:12px; margin-top:14px; min-height:18px; }\n.viz-courseware .lgrid { display:grid; grid-template-columns:repeat(auto-fill, minmax(300px, 1fr)); gap:34px 26px; margin-top:22px; }\n.viz-courseware .lsteps { display:flex; gap:22px; margin-top:16px; font-size:12.5px; color:var(--w-ink2); }\n.viz-courseware .lsteps span { display:flex; align-items:center; gap:7px; }\n.viz-courseware .lsteps b { width:18px; height:18px; border-radius:50%; border:1px solid var(--w-line2); display:grid; place-items:center; font-size:11px; font-weight:500; color:var(--w-ink); }\n.viz-courseware .lint { display:flex; flex-wrap:wrap; gap:8px; margin-top:20px; }\n.viz-courseware .lint button { height:30px; padding:0 12px; border-radius:999px; border:1px solid var(--w-line2); font-size:13px; color:var(--w-ink2); display:flex; align-items:center; gap:6px; }\n.viz-courseware .lint button i { font-style:normal; font-size:11px; color:var(--w-mute); }\n.viz-courseware .lint button:hover { border-color:var(--w-mute); color:var(--w-ink); }\n.viz-courseware .lint button.on { background:var(--w-solid); border-color:var(--w-solid); color:var(--w-on); }\n.viz-courseware .lint button.on i { color:var(--w-on); opacity:.65; }\n.viz-courseware .lfil { display:flex; align-items:center; gap:14px; margin-top:14px; padding-bottom:12px; border-bottom:1px solid var(--w-line); }\n.viz-courseware .lfil select { border:0; background:transparent; color:var(--w-ink2); font:inherit; font-size:13px; cursor:pointer; padding:0; }\n.viz-courseware .lfil .lcount { margin:0 0 0 auto; min-height:0; }\n.viz-courseware .lcard { cursor:pointer; }\n.viz-courseware .lth { position:relative; aspect-ratio:16/9; border-radius:10px; background:#fff; border:1px solid var(--w-line); overflow:hidden;\n  transition:border-color .15s, box-shadow .15s; }\n.viz-courseware .lth img { width:100%; height:100%; object-fit:contain; display:block; }\n.viz-courseware .lcard:hover .lth { box-shadow:0 6px 20px rgba(0,0,0,.06); }\n.viz-courseware .lcard:hover .lth { border-color:var(--w-ink); }\n.viz-courseware .lact { position:absolute; right:10px; bottom:10px; display:flex; gap:6px; opacity:0; transform:translateY(4px); transition:opacity .15s, transform .15s; }\n.viz-courseware .lcard:hover .lact, .viz-courseware .lcard:focus-within .lact { opacity:1; transform:none; }\n.viz-courseware .lact button { font-size:12px; padding:5px 10px; border-radius:7px; background:#1D1D1F; color:#fff; }\n.viz-courseware .lact button + button { background:#fff; color:#1D1D1F; box-shadow:0 0 0 1px #DCDCE0; }\n.viz-courseware .lcard .lq { margin-top:14px; font-family:var(--sans); font-size:15px; font-weight:600; line-height:1.45; color:var(--w-ink); }\n.viz-courseware .lcard .ln { margin-top:5px; font-size:12.5px; color:var(--w-ink2); }\n.viz-courseware .lcard .ln span { color:var(--w-mute); margin-left:8px; }\n.viz-courseware .lcard .lx { margin-top:7px; font-size:12px; line-height:1.55; color:var(--w-mute); display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }\n.viz-courseware .lcard .lg { margin-top:7px; font-size:11.5px; color:var(--w-ink2); display:flex; align-items:center; gap:5px; }\n.viz-courseware .lcard .lg svg.i { width:13px; height:13px; color:var(--w-mute); flex:none; }\n/* 空页：先去图表库 */\n.viz-courseware .emptypage .golib { display:flex; align-items:center; gap:10px; margin-top:6px; padding:11px 18px; border-radius:10px; background:#1D1D1F; color:#fff; font-size:13.5px; }\n.viz-courseware .emptypage .golib small { color:rgba(255,255,255,.6); font-size:12px; }\n.viz-courseware .emptypage .golib svg.i { color:#fff; }\n.viz-courseware .pop .golib.pg { display:flex; align-items:center; gap:10px; width:100%; padding:10px 12px; border-radius:10px; background:var(--w-solid); color:var(--w-on); font-size:13px; text-align:left; }\n.viz-courseware .pop .golib.pg small { margin-left:auto; opacity:.65; font-size:12px; }\n.viz-courseware .pop .golib.pg svg.i { color:var(--w-on); }\n.viz-courseware .emptypage .scns { grid-template-columns:repeat(5, auto); gap:8px; margin-top:6px; }\n.viz-courseware .emptypage .scn { flex-direction:row; padding:7px 12px; font-size:12.5px; gap:6px; }\n\n/* ===== 0.9.2 · 字与版权（作者 10-28：字太粗显得廉价；学大厂——系统字、靠字号与灰度分层，不靠加粗） =====\n   界面字：拉丁字母与数字先用系统的 Segoe UI / San Francisco，汉字落到苹方 / 微软雅黑 UI。\n   字重只用 400 与 500：微软雅黑没有 500，会按常规字重显示，不会像 600 那样被渲染成粗体。 */\n.viz-courseware { --sans:-apple-system,BlinkMacSystemFont,\"Segoe UI Variable Text\",\"Segoe UI\",\"Helvetica Neue\",\"PingFang SC\",\"HarmonyOS Sans SC\",\"Microsoft YaHei UI\",\"Microsoft YaHei\",\"Noto Sans CJK SC\",\"Source Han Sans SC\",sans-serif;\n  --brand-song:\"方正小标宋简体\",\"FZXiaoBiaoSong-B05S\",\"FZXiaoBiaoSong-B05\",\"STZhongsong\",\"华文中宋\",\"Source Han Serif SC\",\"Noto Serif CJK SC\",\"Songti SC\",\"SimSun\",serif; }\n.viz-courseware, .viz-courseware { font-family:var(--sans); font-weight:400; }\n.viz-courseware .lh1 { font-size:26px; font-weight:500; letter-spacing:0; color:var(--w-ink); }\n.viz-courseware .lsub { color:var(--w-mute); font-size:13px; line-height:1.7; }\n.viz-courseware .lcard .lq { font-size:15px; font-weight:500; letter-spacing:0; color:var(--w-ink); }\n.viz-courseware .lcard .ln { color:var(--w-ink2); }\n.viz-courseware .emptypage b { font-weight:500; letter-spacing:0; }\n.viz-courseware .rail .thumb.on .no { font-weight:500; }\n.viz-courseware .title-in, .viz-courseware .step span, .viz-courseware .c.on, .viz-courseware .ib.ai, .viz-courseware .req b, .viz-courseware .lawyer summary, .viz-courseware .provtip b, .viz-courseware .prov b, .viz-courseware .ai-wait, .viz-courseware .rbtn.on { font-weight:500; }\n/* 步骤圆圈里的数字居中：数字用系统字（微软雅黑的数字上下留白不对称，会偏），行高等于圆的高度 */\n.viz-courseware .lsteps b { width:18px; height:18px; padding:0; display:inline-flex; align-items:center; justify-content:center;\n  font:500 10.5px/18px -apple-system,BlinkMacSystemFont,\"Segoe UI\",\"Helvetica Neue\",Arial,sans-serif;\n  font-variant-numeric:tabular-nums; text-align:center; }\n\n/* 品牌：上面一行是产品名（小标宋，网页能保证的标准标题字；没装小标宋就落到华文中宋 / 思源宋体），下面一行小字是项目名与模块号（作者 10-28 选 B：中文） */\n.viz-courseware .logo.bmark { align-items:center; gap:11px; padding:8px 10px 20px; }\n.viz-courseware .bm-av { width:34px; height:34px; }\n.viz-courseware .bm-txt { flex-direction:column; align-items:flex-start; gap:5px; }\n.viz-courseware .bm-name { font-family:var(--brand-song); font-size:17.5px; font-weight:700; letter-spacing:.06em; color:var(--w-ink); line-height:1.05; }\n.viz-courseware.has-xbs .bm-name { font-weight:400; }          /* 方正小标宋本身就重：不再伪加粗 */\n.viz-courseware .bm-sub { font-family:var(--sans); font-size:8.6px; font-weight:400; letter-spacing:.07em; color:var(--w-mute); line-height:1; text-transform:uppercase; white-space:nowrap; }\n.viz-courseware .bm-sub.zh { font-size:11px; letter-spacing:.08em; text-transform:none; }\n\n/* 侧栏底部：版本与版权一行小字，点开是「关于」 */\n.viz-courseware .sbabout { display:block; width:100%; text-align:left; padding:8px 10px 2px; font-size:11px; line-height:1.5; color:var(--w-faint);\n  font-variant-numeric:tabular-nums; }\n.viz-courseware .sbabout:hover { color:var(--w-ink2); }\n/* 「关于」面板 */\n.viz-courseware .about-mask { position:fixed; inset:0; z-index:90; background:rgba(0,0,0,.18); display:grid; place-items:center; }\n.viz-courseware .about { width:min(520px, calc(100vw - 32px)); max-height:calc(100vh - 64px); overflow:auto; background:var(--w-bg); color:var(--w-ink);\n  border-radius:14px; box-shadow:var(--w-pop); padding:28px 30px 24px; position:relative; }\n.viz-courseware .about .ab-h { display:flex; align-items:center; gap:12px; }\n.viz-courseware .about .ab-h img { width:40px; height:40px; border-radius:50%; box-shadow:0 0 0 1px var(--w-line); }\n.viz-courseware .about .ab-name { font-family:var(--brand-song); font-size:20px; font-weight:700; letter-spacing:.05em; }\n.viz-courseware.has-xbs .about .ab-name { font-weight:400; }\n.viz-courseware .about .ab-en { font-size:10px; letter-spacing:.14em; text-transform:uppercase; color:var(--w-mute); margin-top:5px; }\n.viz-courseware .about dl { display:grid; grid-template-columns:72px 1fr; gap:9px 14px; margin:22px 0 0; font-size:13px; }\n.viz-courseware .about dt { color:var(--w-mute); }\n.viz-courseware .about dd { margin:0; color:var(--w-ink); font-variant-numeric:tabular-nums; }\n.viz-courseware .about dd a { color:var(--w-ink); text-decoration:underline; text-decoration-color:var(--w-line2); text-underline-offset:3px; }\n.viz-courseware .about .ab-ip { margin-top:20px; padding-top:16px; border-top:1px solid var(--w-line); font-size:12px; line-height:1.8; color:var(--w-ink2); }\n.viz-courseware .about .ab-ip b { display:block; font-weight:500; color:var(--w-ink); margin-bottom:4px; font-size:12.5px; }\n.viz-courseware .about .ab-ip p { margin:0 0 6px; }\n.viz-courseware .about .ab-copy { margin-top:14px; font-size:11px; color:var(--w-mute); }\n" + `
.viz-courseware{position:relative;height:100%;min-height:640px;color-scheme:light}
.viz-courseware .app{height:100%;min-height:640px}
.viz-courseware .viz-conflict-mask{position:fixed;inset:0;z-index:4000;background:rgba(15,23,42,.45);display:flex;align-items:center;justify-content:center;padding:24px}
.viz-courseware .viz-conflict{background:var(--panel,#fff);color:var(--ink,#1F2933);border:1px solid var(--line,#D6DAE0);border-radius:12px;max-width:1200px;width:100%;max-height:88vh;overflow:auto;padding:20px 24px;box-shadow:0 18px 50px rgba(0,0,0,.28)}
.viz-courseware .viz-conflict h3{margin:0 0 6px;font-size:18px}
.viz-courseware .viz-conflict h4{margin:16px 0 8px;font-size:14px}
.viz-courseware .viz-conflict h5{margin:0 0 6px;font-size:12px;color:var(--ink2,#6B7280)}
.viz-courseware .viz-conflict-cols{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
.viz-courseware .viz-conflict-cols>div{border:1px solid var(--line,#D6DAE0);border-radius:8px;padding:8px;background:var(--bg,#ECEEF1);min-width:0}
.viz-courseware .viz-conflict-json{margin:0;font-size:11px;line-height:1.45;white-space:pre-wrap;word-break:break-all;max-height:260px;overflow:auto;background:var(--panel,#fff);border-radius:6px;padding:6px}
.viz-courseware .viz-conflict-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}
.viz-courseware .viz-conflict-actions button{font:inherit;font-size:13px;min-height:32px;padding:6px 12px;border:1px solid var(--line,#D6DAE0);border-radius:6px;background:var(--panel,#fff);color:var(--ink,#1F2933);cursor:pointer}
.viz-courseware .viz-conflict-actions button.on,.viz-courseware .viz-conflict-actions button#viz-conflict-apply{background:var(--acc,#991B1B);color:#fff;border-color:var(--acc,#991B1B)}
.viz-courseware .viz-conflict-actions button:disabled{opacity:.45;cursor:default}
.viz-courseware .viz-export-status{font-size:13px;margin:8px 0}
.viz-courseware .viz-export-actions{display:flex;gap:8px;flex-wrap:wrap;margin:10px 0}
`

/* ---------- 宿主容器 DOM（源 studio.html body 的壳：去品牌资源、去 AI/图表库/名片入口） ---------- */
const TEMPLATE = `
<div class="app">
  <nav class="rail" aria-label="课件">
    <div class="logo bmark" title="法律课件大师 · V7">
      <span class="bm-txt"><span class="bm-name">法律课件大师</span><span class="bm-sub zh" id="bmSub">课件画布 · V7</span></span>
    </div>
    <button class="rbtn newpage" id="newPageBtn" title="加一页"><span class="pill plus" data-ic="plus"></span>新建一页</button>
    <button class="rbtn on" data-tab="parts" title="卡片"><span class="pill" data-ic="parts"></span>卡片</button>
    <button class="rbtn" data-tab="tpl" title="版式"><span class="pill" data-ic="tpl"></span>版式</button>
    <button class="rbtn" data-tab="export" title="导出"><span class="pill" data-ic="download"></span>导出</button>
    <div class="sbsec">页面</div>
    <div class="film" id="film"></div>
    <div class="sbfoot">
      <button class="rbtn" id="helpBtn"><span class="pill" data-ic="help"></span>快捷键</button>
    </div>
  </nav>
  <aside class="side" id="side"></aside>
  <main class="main">
    <div class="bar">
      <input class="title-in" id="deckTitle" aria-label="课件标题">
      <button class="pchk" id="pageCheck" hidden></button>
      <span class="status" id="status">载入中…</span>
      <div class="spacer"></div>
      <div class="group" id="styleSeg"></div>
      <div class="group">
        <button class="ib" id="undoBtn" title="撤销 Ctrl+Z" data-ic="undo"></button>
        <button class="ib" id="redoBtn" title="重做 Ctrl+Shift+Z" data-ic="redo"></button>
        <button class="ib" id="gridBtn" title="显示网格 G"><span data-ic="grid"></span></button>
      </div>
      <button class="ib primary" id="exportBtn" title="导出全部（PPTX，含出处备注）">导出</button>
    </div>
    <div class="stagebox">
      <div class="stagewrap" id="stagewrap">
        <div class="stage" id="stage">
          <div id="svgHost"></div>
          <div id="reserve"></div>
          <div class="gridlines" id="gridlines"></div>
          <div id="overlay"></div>
        </div>
      </div>
      <div class="zoombar" id="zoomGroup">
        <button class="ib" id="zoomOut" title="缩小 Ctrl+-" data-ic="minus"></button>
        <button class="ib" id="zoomFit" title="适应窗口 Ctrl+0（按住 Ctrl / ⌘ 滚轮缩放）">100%</button>
        <button class="ib" id="zoomIn" title="放大 Ctrl+=" data-ic="plus"></button>
      </div>
    </div>
  </main>
  <aside class="insp" id="insp"></aside>
</div>
<div class="toast" id="toast"></div>
<div class="provtip" id="provTip" hidden></div>
<div id="conflictHost"></div>`

/* ---------- 三栏冲突合并（纯函数，可单测） ----------
 * 异页改动自动合并；同一页两边都改且不同 → 进 conflicts，由律师在 base/mine/theirs 三栏里点选。
 * choices: { 'slide:<id>'|'meta:<field>': 'mine'|'theirs' }；未选中的冲突留在 conflicts 中（不静默覆盖）。 */
export function mergeDeck(base, mine, theirs, choices = {}) {
  const by = (d) => Object.fromEntries(((d && d.slides) || []).map((s) => [s.id, s]))
  const B = by(base), M = by(mine), T = by(theirs)
  const conflicts = []
  const out = JSON.parse(JSON.stringify(theirs || {}))
  for (const k of ['title', 'style', 'frame', 'footer_logo']) {
    const b = JSON.stringify(base ? base[k] : undefined), m = JSON.stringify(mine ? mine[k] : undefined), t = JSON.stringify(theirs ? theirs[k] : undefined)
    if (m === b) continue
    if (t !== b && m !== t) {
      const key = 'meta:' + k
      const pick = choices[key]
      if (!pick) { conflicts.push({ key, kind: 'meta', field: k, base: base ? (base[k] ?? null) : null, mine: mine ? (mine[k] ?? null) : null, theirs: theirs ? (theirs[k] ?? null) : null }); continue }
      if (pick === 'mine') { if (mine[k] === undefined) delete out[k]; else out[k] = mine[k] }
      continue
    }
    if (mine[k] === undefined) delete out[k]; else out[k] = mine[k]
  }
  const slides = []
  const handled = new Set()
  for (const s of (theirs && theirs.slides) || []) {
    const id = s.id
    handled.add(id)
    const hasB = Object.prototype.hasOwnProperty.call(B, id), hasM = Object.prototype.hasOwnProperty.call(M, id)
    const b = hasB ? JSON.stringify(B[id]) : undefined
    const m = hasM ? JSON.stringify(M[id]) : undefined
    const t = JSON.stringify(T[id])
    const mineChanged = hasM ? m !== b : false
    const theirsChanged = t !== b
    if (hasB && !hasM) {                                   /* 本窗口删了这页 */
      if (!theirsChanged) continue                          /* 对方没动 → 保持删除 */
      const key = 'slide:' + id, pick = choices[key]
      if (!pick) { conflicts.push({ key, kind: 'slide', id, index: slides.length, base: B[id], mine: null, theirs: T[id], reason: 'deleted-vs-edited' }); continue }
      if (pick === 'theirs') slides.push(JSON.parse(JSON.stringify(T[id])))
      continue
    }
    if (mineChanged && theirsChanged && m !== t) {
      const key = 'slide:' + id, pick = choices[key]
      if (!pick) { conflicts.push({ key, kind: 'slide', id, index: slides.length, base: hasB ? B[id] : null, mine: M[id], theirs: T[id] }); continue }
      slides.push(JSON.parse(JSON.stringify(pick === 'mine' ? M[id] : T[id])))
    } else if (mineChanged && m !== undefined) {
      slides.push(JSON.parse(JSON.stringify(M[id])))
    } else {
      slides.push(JSON.parse(JSON.stringify(T[id])))
    }
  }
  for (const s of (mine && mine.slides) || []) {           /* 对方删了、本窗口改了这页 */
    const id = s.id
    if (handled.has(id)) continue
    handled.add(id)
    if (!Object.prototype.hasOwnProperty.call(B, id)) continue   /* 本窗口新增页，下面统一插入 */
    const mineChanged = JSON.stringify(s) !== JSON.stringify(B[id])
    if (!mineChanged) continue
    const key = 'slide:' + id, pick = choices[key]
    if (!pick) { conflicts.push({ key, kind: 'slide', id, index: slides.length, base: B[id], mine: s, theirs: null, reason: 'edited-vs-deleted' }); continue }
    if (pick === 'mine') slides.push(JSON.parse(JSON.stringify(s)))
  }
  ;((mine && mine.slides) || []).forEach((s, i) => {       /* 本窗口新增页：插在它原来前一页后面 */
    if (Object.prototype.hasOwnProperty.call(B, s.id) || Object.prototype.hasOwnProperty.call(T, s.id)) return
    const prev = i ? mine.slides[i - 1].id : null
    const at = prev ? slides.findIndex((x) => x.id === prev) : -1
    slides.splice(at + 1, 0, JSON.parse(JSON.stringify(s)))
  })
  out.slides = slides
  return { deck: out, conflicts }
}

/* ---------- 挂载入口 ---------- */
export function mountCourseware(root, api) {
  if (!root || typeof root.appendChild !== 'function') throw new Error('mountCourseware 需要宿主容器 root')
  if (!api || typeof api.open !== 'function') throw new Error('mountCourseware 需要注入 api 回调（open/save/compose/export/download）')
  const doc = root.ownerDocument
  const win = doc.defaultView || (typeof window !== 'undefined' ? window : globalThis)
  const wrap = doc.createElement('div')
  wrap.className = 'viz-courseware'
  wrap.dataset.style = '奇川风'
  wrap.innerHTML = TEMPLATE
  root.appendChild(wrap)
  const styleEl = doc.createElement('style')
  styleEl.dataset.plugin = 'viz-courseware'
  styleEl.textContent = SCOPED_CSS
  doc.head.appendChild(styleEl)
  const $ = (sel, el = wrap) => el.querySelector(sel)
  const $$ = (sel, el = wrap) => Array.from(el.querySelectorAll(sel))
  const cssEscape = (v) => (win.CSS && typeof win.CSS.escape === 'function' ? win.CSS.escape(String(v)) : String(v).replace(/[^a-zA-Z0-9_-]/g, (c) => '\\' + c))
  const raf = typeof win.requestAnimationFrame === 'function' ? (cb) => win.requestAnimationFrame(cb) : (cb) => setTimeout(cb, 0)
  const listeners = []
  const on = (target, type, fn, opts) => { target.addEventListener(type, fn, opts); listeners.push(() => target.removeEventListener(type, fn, opts)) }
  const timers = new Set()
  const later = (fn, ms) => { const id = setTimeout(() => { timers.delete(id); if (!destroyed) fn() }, ms); timers.add(id); return id }
  const clearLater = (id) => { if (id) { clearTimeout(id); timers.delete(id) } }
  const BlobCtor = win.Blob || (typeof Blob !== 'undefined' ? Blob : null)
  const urlApi = win.URL || (typeof URL !== 'undefined' ? URL : null)
  const createObjectURL = (data, mime) => {
    if (urlApi && typeof urlApi.createObjectURL === 'function' && BlobCtor) return urlApi.createObjectURL(new BlobCtor([data], { type: mime }))
    return 'data:' + mime + ';charset=utf-8,' + encodeURIComponent(String(data))
  }
  const revokeObjectURL = (url) => { try { if (url && String(url).startsWith('blob:') && urlApi && urlApi.revokeObjectURL) urlApi.revokeObjectURL(url) } catch (e) {} }
  const decodeBase64 = (b64) => {
    if (win.atob) { const bin = win.atob(b64); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out }
    return new Uint8Array(Buffer.from(b64, 'base64'))
  }

  let destroyed = false
  /* 同一 job 的 api 调用串行化（/command 单并发；cancel 不排队，可打断在途 export） */
  let apiChain = Promise.resolve()
  const callApi = (name, ...args) => {
    const start = () => api[name](...args)
    const p = apiChain.then(start, start)
    apiChain = p.then(() => undefined, () => undefined)
    return p
  }

  /* ---------- 状态（源 studio.html 的 S；verify 缓存/历史/脏标志沿原语义） ---------- */
  const S = {
    deck: null, R: null, cur: 0, sel: null, ver: {}, reps: {}, past: [], future: [],
    tab: 'parts', grid: false, scale: 1, drag: null, saving: false, dirty: false, exporting: null,
    readMode: null, readFor: null, pick: [], seen: {}, synced: null, snap: null, zoom: 1,
    repKey: {}, lastTap: null, tidyRef: null, chartlib: null, brand: null,
  }
  const slide = () => S.deck.slides[S.cur]
  const mods = () => slide().modules
  const T = (type) => S.R.types[type]
  function styleR() { return S.R.styles[S.deck.style] }
  const status = (s) => { const el = $('#status'); if (el) el.textContent = s }
  const toast = (msg, ms = 2400) => { const t = $('#toast'); if (!t) return; t.textContent = msg; t.classList.add('on'); if (toast.h) clearLater(toast.h); toast.h = later(() => t.classList.remove('on'), ms) }

  /* ---------- 缩略图版本缓存（钥匙 = 第几页 + 页 id + 该页版本 + 整套设置） ---------- */
  const SVGC = new Map(), SVGD = new Map(), SVGL = new Map()
  const gkey = () => [S.deck.style, JSON.stringify(S.deck.frame || null), S.deck.footer_logo ? 1 : 0, S.seen.brand || 0].join('|')
  function slideKey(i) { const s = S.deck.slides[i]; return `${i}|${s.id}|${S.ver[s.id] || 0}|${gkey()}` }
  const synced = () => !S.dirty && !S.saving && JSON.stringify(S.deck) === S.synced
  function slideSvg(i) {
    const s = S.deck.slides[i], k = slideKey(i)
    if (SVGC.has(k)) return SVGC.get(k)
    if (!synced()) return Promise.resolve({ text: '', url: '' })
    const p = Promise.resolve()
      .then(() => callApi('compose', { index: i, id: s.id }))
      .then((r) => {
        const row = r && r.by_id ? r.by_id[s.id] : r && r.id === s.id ? r : null
        if (!row || typeof row.svg !== 'string' || !row.svg) { SVGC.delete(k); return { text: '', url: '' } }
        const text = row.svg
        for (const k2 of [...SVGC.keys()]) if (k2 !== k && k2.split('|')[1] === s.id) { SVGC.delete(k2); SVGD.delete(k2) }
        const url = createObjectURL(text, 'image/svg+xml')
        const old = SVGL.get(s.id)
        if (old) setTimeout(() => revokeObjectURL(old), 15000)
        SVGD.set(k, url); SVGL.set(s.id, url)
        if (row.report) { S.reps[s.id] = row.report; S.repKey[s.id] = k }
        return { text, url }
      })
      .catch(() => { SVGC.delete(k); return { text: '', url: '' } })
    SVGC.set(k, p)
    return p
  }
  function fillThumbs() {
    $$('.thumb img[data-k]').forEach((img) => {
      const thumb = img.closest('.thumb')
      if (!thumb) return
      const i = +thumb.dataset.i, k = img.dataset.k
      if (!S.deck.slides[i] || slideKey(i) !== k || img.dataset.loaded === k) return
      slideSvg(i).then((x) => { if (!destroyed && x.url && img.dataset.k === k) { img.src = x.url; img.dataset.loaded = k } })
    })
  }

  /* ---------- 撤销 / 保存 / 同页冲突 ---------- */
  function commit(label) {
    S.past.push(S.snap); if (S.past.length > 120) S.past.shift()
    S.future = []; S.snap = JSON.stringify(S.deck)
    S.ver[slide().id] = (S.ver[slide().id] || 0) + 1
    renderAll(); void save(); if (label) status(label)
  }
  function undo() { if (!S.past.length) return; S.future.push(S.snap); S.snap = S.past.pop(); restore() }
  function redo() { if (!S.future.length) return; S.past.push(S.snap); S.snap = S.future.pop(); restore() }
  function restore() {
    S.deck = JSON.parse(S.snap); S.cur = Math.min(S.cur, S.deck.slides.length - 1)
    if (S.sel && !mods().some((m) => m.id === S.sel)) S.sel = null
    for (const s of S.deck.slides) S.ver[s.id] = (S.ver[s.id] || 0) + 1
    applyStyle(); renderAll(); void save()
  }
  async function saveNow() { while (S.saving) await new Promise((r) => setTimeout(r, 20)) }
  async function save() {
    S.dirty = true
    if (S.saving) return
    S.saving = true
    try {
      let tries = 0
      while (S.dirty) {
        S.dirty = false
        status('保存中…')
        const body = JSON.stringify(S.deck)
        let r
        try {
          r = await callApi('save', { base: S.seen.deck ?? '', deck: JSON.parse(body) })
        } catch (error) {
          S.dirty = true; status('未保存'); toast(error && error.message ? error.message : '保存失败：请稍后重试', 5000); break
        }
        if (destroyed) return
        if (r && r.conflict && tries++ < 5) {
          const baseDeck = JSON.parse(S.synced || body)
          const theirs = r.deck
          const merged = mergeDeck(baseDeck, S.deck, theirs)
          if (merged.conflicts.length) {
            const choices = await resolveConflicts(merged.conflicts)
            if (destroyed) return
            if (!choices) { S.dirty = true; status('未保存（同页冲突待选择）'); toast('同页冲突还没选择：没有覆盖对方的内容', 5000); break }
            const resolved = mergeDeck(baseDeck, S.deck, theirs, choices)
            if (resolved.conflicts.length) { S.dirty = true; status('未保存（同页冲突待选择）'); break }
            S.deck = resolved.deck
          } else {
            S.deck = merged.deck
          }
          S.synced = JSON.stringify(theirs); S.seen.deck = r.mtime; S.dirty = true
          S.cur = Math.min(S.cur, S.deck.slides.length - 1)
          if (S.sel && !mods().some((x) => x.id === S.sel)) S.sel = null
          for (const s of S.deck.slides) S.ver[s.id] = (S.ver[s.id] || 0) + 1
          S.snap = JSON.stringify(S.deck); renderAll(); renderInspector()
          toast(merged.conflicts.length ? '同页冲突已按您的选择合并，双方其余页的改动都在' : '另一个窗口同时改了课件：已合并，两边的改动都在', 5000)
          continue
        }
        if (!r || !r.ok) { S.dirty = true; status('未保存'); toast((r && (r.error || r.message)) || '保存失败：请刷新页面', 5000); break }
        S.synced = body; S.seen.deck = r.mtime; status('已自动保存')
      }
    } catch (error) {
      S.dirty = true; status('未保存'); toast(error && error.message ? error.message : '保存失败：请稍后重试', 5000)
    } finally {
      S.saving = false
    }
    if (!destroyed) { refreshSlide(); refreshReports() }
  }
  function resolveConflicts(conflicts) {
    return new Promise((resolve) => {
      const hostEl = $('#conflictHost')
      const block = (s) => (s == null ? '<p class="jv-muted">（此页已删除）</p>' : `<pre class="viz-conflict-json">${esc(JSON.stringify(s, null, 1))}</pre>`)
      hostEl.innerHTML = `<div class="viz-conflict-mask" role="dialog" aria-label="同页冲突">
        <div class="viz-conflict">
          <h3>同一页在另一个窗口也被改了：请选择保留哪一份</h3>
          <p class="jv-muted">异页改动已自动合并。下面每一处同页冲突都由您点选，不会静默覆盖任何一方。</p>
          ${conflicts.map((c, i) => `<section class="viz-conflict-item" data-conflict="${i}" data-key="${esc(c.key)}">
            <h4>${c.kind === 'slide' ? '第 ' + (c.index != null ? Number(c.index) + 1 : '?') + ' 页 · ' + esc(c.id) : '课件属性 · ' + esc(c.field)}</h4>
            <div class="viz-conflict-cols">
              <div><h5>base（上次同步）</h5>${c.kind === 'slide' ? block(c.base) : esc(JSON.stringify(c.base))}</div>
              <div><h5>mine（本窗口）</h5>${c.kind === 'slide' ? block(c.mine) : esc(JSON.stringify(c.mine))}</div>
              <div><h5>theirs（对方窗口）</h5>${c.kind === 'slide' ? block(c.theirs) : esc(JSON.stringify(c.theirs))}</div>
            </div>
            <div class="viz-conflict-actions">
              <button type="button" data-choice="mine" data-i="${i}">采用本窗口（mine）</button>
              <button type="button" data-choice="theirs" data-i="${i}">采用对方（theirs）</button>
            </div>
          </section>`).join('')}
          <div class="viz-conflict-actions">
            <button type="button" id="viz-conflict-apply" disabled>按所选合并并保存</button>
            <button type="button" id="viz-conflict-cancel">先不保存</button>
          </div>
        </div>
      </div>`
      const picks = {}
      const applyBtn = $('#viz-conflict-apply', hostEl)
      $$('[data-choice]', hostEl).forEach((btn) => btn.addEventListener('click', () => {
        const i = Number(btn.dataset.i)
        picks[conflicts[i].key] = btn.dataset.choice
        $$('[data-conflict="' + i + '"] [data-choice]', hostEl).forEach((b) => b.classList.toggle('on', b === btn))
        if (applyBtn) applyBtn.disabled = Object.keys(picks).length < conflicts.length
      }))
      const done = (value) => { hostEl.innerHTML = ''; resolve(value) }
      if (applyBtn) applyBtn.addEventListener('click', () => done({ ...picks }))
      const cancelBtn = $('#viz-conflict-cancel', hostEl)
      if (cancelBtn) cancelBtn.addEventListener('click', () => done(null))
    })
  }

  /* ---------- 画面 ---------- */
  async function refreshSlide() {
    const i = S.cur, k = slideKey(i)
    const x = await slideSvg(i)
    if (destroyed || i !== S.cur || slideKey(i) !== k || !x.text) return
    $('#svgHost').innerHTML = x.text
    fillThumbs(); markDragging()
  }
  let repTimer = null
  function refreshReports() {
    clearLater(repTimer)
    repTimer = later(async () => {
      repTimer = null
      if (destroyed || !S.deck) return
      const keys = S.deck.slides.map((s, i) => [s.id, slideKey(i)])
      const want = keys.filter(([id, k]) => S.repKey[id] !== k)
      if (want.length) {
        try {
          const r = await callApi('compose', { ids: want.map(([id]) => id) })
          if (destroyed) return
          for (const [id, k] of want) {
            const row = r && r.by_id ? r.by_id[id] : null
            if (row && row.report) { S.reps[id] = row.report; S.repKey[id] = k }
          }
        } catch (error) { return }
      }
      renderOverlay(); renderFilm(); renderInspector(true)
    }, 300)
  }
  const ZOOM_MAX_PX = 2
  function fit() {
    const wrapEl = $('#stagewrap'); if (!wrapEl) return
    const r = wrapEl.getBoundingClientRect()
    const g = S.R.grid
    S.fitScale = Math.min((r.width - 8) / g.W, (r.height - 40) / g.H)
    if ((r.height - g.H * S.fitScale) / 2 < 40 && (r.width - g.W * S.fitScale) / 2 < 140) S.fitScale = Math.min(S.fitScale, (r.height - 88) / g.H)
    S.zoom = Math.max(1, Math.min(S.zoom, Math.max(1, ZOOM_MAX_PX / S.fitScale)))
    S.scale = S.fitScale * S.zoom
    const st = $('#stage'); st.style.width = g.W * S.scale + 'px'; st.style.height = g.H * S.scale + 'px'
    wrapEl.classList.toggle('zoomed', S.zoom > 1)
    const zf = $('#zoomFit'); if (zf) zf.textContent = Math.round(S.scale * 100) + '%'
    renderReserve(); renderGridlines(); renderOverlay()
  }
  function setZoom(z, cx, cy) {
    const wrapEl = $('#stagewrap'), wr = wrapEl.getBoundingClientRect()
    if (cx === undefined) { cx = wr.left + wr.width / 2; cy = wr.top + wr.height / 2 }
    const sr = $('#stage').getBoundingClientRect()
    const px = (cx - sr.left) / S.scale, py = (cy - sr.top) / S.scale
    S.zoom = z; fit()
    const st = $('#stage')
    wrapEl.scrollLeft = st.offsetLeft + px * S.scale - (cx - wr.left)
    wrapEl.scrollTop = st.offsetTop + py * S.scale - (cy - wr.top)
  }
  const zoomStep = (dir, cx, cy) => setZoom(dir > 0 ? S.zoom * 1.25 : S.zoom / 1.25, cx, cy)
  function renderGridlines() {
    const g = S.R.grid, k = S.scale, el = $('#gridlines'); if (!el) return
    let h = ''
    for (let c = 0; c < g.COLS; c++) for (let r = 0; r < g.ROWS; r++) {
      const [x, y, w, hh] = G.px(S.R, { x: c, y: r, w: 1, h: 1 })
      h += `<i style="left:${x * k}px;top:${y * k}px;width:${w * k}px;height:${hh * k}px"></i>`
    }
    el.innerHTML = h; el.classList.toggle('on', S.grid || !!S.drag)
  }
  const radiusCss = (rad) => rad.map((r) => r * S.scale + 'px').join(' ')
  function isEmpty(m) {
    switch (m.type) {
      case 'chart': return !m.file && !m.spec
      case 'figure': return !m.file && !m.data
      case 'statute': return !String(m.law ?? '').trim() || !String(m.text ?? '').trim()
      case 'holding': return !String(m.text ?? '').trim()
      case 'case': return !String(m.case_no ?? '').trim()
      case 'issue': case 'risk': return !String(m.heading ?? '').trim() && !String(m.text ?? '').trim()
      case 'evidence': return !(m.items || []).some((x) => String(x).trim())
      case 'logo': return !(S.brand && S.brand.brand && (S.brand.brand.logo || S.brand.brand.logo_on_dark))
      case 'profile': case 'contact': return false
      case 'bullets': return !(m.items || []).some((x) => String(x).trim())
      case 'stat': return !String(m.value ?? '').trim()
      case 'step': return !String(m.heading ?? '').trim() && !String(m.text ?? '').trim()
      default: return !String(m.text ?? '').trim() && !String(m.kicker ?? '').trim()
    }
  }
  function markDragging() {
    $$('#svgHost .hidebody').forEach((e) => e.classList.remove('hidebody'))
    const d = S.drag
    if (!d || !d.id || d.kind === 'asset') return
    const tag = `${slide().id}.${d.id}`
    $$('#svgHost [data-mod]').forEach((e) => {
      const v = e.getAttribute('data-mod')
      if (v === tag || v.startsWith(tag + '.')) e.classList.add('hidebody')
    })
  }
  function renderOverlay() {
    if (!S.deck) return
    const k = S.scale, ms = mods(), fu = G.fusion(S.R, ms), rep = S.reps[slide().id] || { modules: {} }
    const st = styleR() || {}
    let h = ''
    for (const m of ms) {
      const [x, y, w, hh] = G.cardRect(S.R, m, fu[m.id])
      const rad = G.corners(fu[m.id], st.R, st.r)
      const info = (rep.modules && rep.modules[m.id]) || {}
      const empty = isEmpty(m)
      const dot = (info.problems || []).length && !empty ? '<span class="dot"></span>' : (info.warnings || []).length ? '<span class="dot warn"></span>' : ''
      h += `<div class="mod${S.sel === m.id ? ' sel' : ''}${m.locked ? ' locked' : ''}" data-id="${esc(m.id)}" style="left:${x * k}px;top:${y * k}px;width:${w * k}px;height:${hh * k}px;border-radius:${radiusCss(rad)}">
      <span class="chip">${icon(m.type, 'style="width:14px;height:14px"')}${esc(T(m.type).zh)} · ${m.w}×${m.h}</span>
      ${empty && HINT[m.type] ? `<div class="hint">${icon(m.type === 'figure' && toolOf(m) ? 'figure' : m.type)}${m.type === 'figure' && m.from ? esc(m.from) + '<br>' : ''}${HINT[m.type]}</div>` : ''}
      ${dot}
      ${['n', 'e', 's', 'w', 'se'].map((d) => `<i class="h ${d}" data-h="${d}"></i>`).join('')}
    </div>`
    }
    h += anchorsOverlay(rep)
    if (!ms.length) h += `<div class="emptypage"><b>这一页要讲什么？</b><span>从左边「版式」挑一个组合，或从「卡片」拖一张卡片进来。</span>
      <div class="scns">` + SCENES.filter(([, type]) => type === 'figure').map(([sc, , , zh, , ic]) => `<button class="scn" data-scene-fill="${sc}">${icon(ic)}<span>${esc(zh)}</span></button>`).join('') + `</div></div>`
    $('#overlay').innerHTML = h
    markDragging()
  }
  const toolOf = (m) => m.type === 'chart' ? 'V6' : (String(m.from || '').match(/V[1-6]/) || [''])[0]

  /* ---------- 缩略图与小样 ---------- */
  function renderFilm() {
    const el = $('#film'); if (!el) return
    el.innerHTML = S.deck.slides.map((s, i) => {
      const bad = ((S.reps[s.id] && S.reps[s.id].problems) || []).length
      const k = slideKey(i)
      return `<div class="thumb${i === S.cur ? ' on' : ''}" data-i="${i}" draggable="true">
      <div class="pic"><img alt="" data-k="${esc(k)}"${SVGD.has(k) ? ` src="${SVGD.get(k)}" data-loaded="${esc(k)}"` : SVGL.has(s.id) ? ` src="${SVGL.get(s.id)}"` : ''}></div>
      <span class="no">${String(i + 1).padStart(2, '0')}</span>${bad ? '<span class="bad" title="这一页还没准备好"></span>' : ''}
      <span class="tools"><button data-dup="${i}" title="复制这一页">${icon('copy')}</button><button data-del="${i}" title="删除这一页">${icon('trash')}</button></span>
    </div>`
    }).join('') + `<button class="addpage" id="addPage" title="加一页">${icon('plus')}</button>`
    fillThumbs()
  }
  const tplAccent = () => (styleR() && styleR().accent) || '#991B1B'
  function tplGroups(cols, only) {
    const groups = {}
    for (const [k, t] of Object.entries(S.R.templates)) {
      let g = t.group || '排法'
      if (g === '排法') g = t.mods.some((m) => m.type === 'chart') ? '以图表为中心' : '以诉讼图为中心'
      ;(groups[g] || (groups[g] = [])).push([k, t])
    }
    const want = (only || ['场景', '排法', '整套课件']).flatMap((g) => g === '排法' ? ['以图表为中心', '以诉讼图为中心'] : [g])
    return want.filter((g) => groups[g]).map((g) => `<div class="sec">${g}</div><div class="tpls" style="grid-template-columns:repeat(${cols === 4 ? 4 : 2},1fr)">` +
      groups[g].map(([k, t]) => `<div class="tpl" data-tpl="${k}"><div class="th">${tplThumb(t.mods, tplAccent())}</div><span>${esc(t.zh)}</span></div>`).join('') + '</div>').join('')
  }
  function parkedHtml() {
    const p = slide().parked || []
    if (!p.length) return ''
    return `<div class="sec">暂存 · ${p.length}</div><div class="parked">` +
      p.map((m, i) => `<span class="c" data-park="${i}">${icon(m.type, 'style="width:15px;height:15px"')}${esc(T(m.type).zh)}${m.text ? '：' + esc(String(m.text).slice(0, 8)) : ''}</span>`).join('') +
      '</div><div class="msg n">拖回页面，或在这里留着；暂存的不导出。</div>'
  }
  /* ---------- 侧栏（卡片 / 版式 / 导出） ---------- */
  function renderSide() {
    const el = $('#side'); if (!el) return
    $$('.rbtn[data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === S.tab))
    el.style.setProperty('--pacc', (styleR() && styleR().accent) || '#991B1B')
    const tiles = (list) => '<div class="tiles pv">' + list.map((t) => `<div class="tile pv" data-part="${t}" data-label="${esc(T(t).zh)}"><div class="pvb">${partPreview(t)}</div>
      <div class="pvl"><span>${esc(T(t).zh)}</span><small>${PART_TIP[t] || ''}</small></div></div>`).join('') + '</div>'
    if (S.tab === 'tpl') {
      el.innerHTML = `<h3>版式</h3><div class="msg n">点一个，这一页换成它；放不下的内容进「暂存」，不会丢。</div>` + tplGroups(2) + parkedHtml()
    } else if (S.tab === 'export') {
      const n = S.deck.slides.length
      const bad = S.deck.slides.map((s_, i) => [i, ((S.reps[s_.id] && S.reps[s_.id].problems) || []).length, ((S.reps[s_.id] && S.reps[s_.id].warnings) || []).length]).filter(([, p_, w_]) => p_ || w_)
      el.innerHTML = `<h3>导出</h3><div class="msg n">导出走本机受控命令（studio.py 无头模式）。DOCX 走现 DOCX 通道，CSV 仍标 CSV 不冒 DOC，PPTX 带出处备注。</div>
        <div class="viz-export-actions">
          <button class="c" id="exPptx">导出全部 ${n} 页 PPTX</button>
          <button class="c" id="exDocx">导出 DOCX</button>
          <button class="c" id="exCsv">导出 CSV</button>
          ${S.exporting ? '<button class="c" id="exCancel">取消导出</button>' : ''}
        </div>
        <div class="viz-export-status" id="exStatus">${S.exporting ? '正在导出 ' + esc(S.exporting) + '…' : '未在导出'}</div>
        <div class="sec">导出前检查</div>
        ${bad.length ? bad.map(([i, p_, w_]) => `<div class="msg ${p_ ? 'p' : 'w'}" data-goto-page="${i}" style="cursor:pointer">第 ${i + 1} 页：${p_ ? p_ + ' 处要改' : ''}${p_ && w_ ? '，' : ''}${w_ ? w_ + ' 处请核' : ''}</div>`).join('') : '<div class="msg n">每一页都可以导出。</div>'}`
      const bindEx = (id, fn) => { const b = $('#' + id, el); if (b) b.onclick = fn }
      bindEx('exPptx', () => doExport('pptx', $('#exPptx', el)))
      bindEx('exDocx', () => doExport('docx', $('#exDocx', el)))
      bindEx('exCsv', () => doExport('csv', $('#exCsv', el)))
      bindEx('exCancel', () => cancelExport())
      $$('[data-goto-page]', el).forEach((x) => (x.onclick = () => { S.cur = +x.dataset.gotoPage; S.sel = null; renderAll(); renderInspector(); refreshSlide() }))
    } else {
      el.innerHTML = `<h3>卡片</h3><div class="msg n">拖到页面上，或点一下放进这一页空着的地方。</div>` + PARTS.map(([name, list]) => `<div class="sec">${name}</div>` + tiles(list)).join('') +
        `<div class="sec">更多卡片</div>` + tiles(MORE_PARTS) + `<div class="msg n" style="margin-top:12px">结论拖到图的上下方会吸过去。选中图，在右侧放编号、切片。</div>` + parkedHtml()
    }
    const closeBtn = doc.createElement('button')
    closeBtn.className = 'dclose'; closeBtn.id = 'sideClose'; closeBtn.title = '收起'; closeBtn.innerHTML = icon('close')
    el.insertAdjacentHTML('afterbegin', closeBtn.outerHTML)
    const sc = $('#sideClose', el); if (sc) sc.onclick = () => { wrap.classList.add('noside'); raf(() => fit()) }
  }

  /* ---------- 属性面板与读图 ---------- */
  const stepper = (k, v) => `<div class="step"><button data-step="${k}" data-d="-1">−</button><span>${v}</span><button data-step="${k}" data-d="1">+</button></div>`
  function readInfo(m) { return ((S.reps[slide().id] || {}).modules || {})[m.id] || {} }
  function anchorsOverlay(rep) {
    const m = mods().find((x) => x.id === S.sel)
    if (!m || !S.readMode || S.readFor !== m.id) return ''
    const info = ((rep && rep.modules) || {})[m.id] || {}, k = S.scale, pins = m.pins || []
    return (info.anchors || []).map((a) => {
      const n = pins.indexOf(a.key) + 1, pick = (S.readMode === 'crop' && S.pick.includes(a.key)) || (S.readMode === 'focus' && (m.focus || []).includes(a.key))
      const [x, y, w, h] = a.box
      return `<div class="anc${n && S.readMode === 'pin' ? ' on' : ''}${pick ? ' pick' : ''}" data-key="${esc(a.key)}" title="${esc(a.label || a.key)}"
      style="left:${(x - 3) * k}px;top:${(y - 3) * k}px;width:${(w + 6) * k}px;height:${(h + 6) * k}px">${n && S.readMode === 'pin' ? `<b>${n}</b>` : ''}</div>`
    }).join('')
  }
  function provSection(m) {
    const info = readInfo(m), pv = info.prov
    if (!pv || !Object.keys(pv).length) return ''
    const lab = Object.fromEntries((info.anchors || []).map((a) => [a.key, a.label || '']))
    const rows = Object.entries(pv).slice(0, 60).map(([k, p]) =>
      `<div class="prov"><b>${esc(p.head || lab[k] || k)}</b>${p.src ? `<span>${esc(p.src)}</span>` : ''}${p.refs ? `<span>${esc(p.refs)}</span>` : ''}${p.quote ? `<q>${esc(p.quote)}</q>` : ''}</div>`).join('')
    return `<div class="sec">出处</div><div class="msg n">鼠标停在图里的元素上也能看到。只读原模块写好的出处，不编。</div><div class="provlist">${rows}</div>`
  }
  function provAt(e) {
    if (S.drag) return null
    let el = e.target && e.target.closest && e.target.closest('#overlay .mod')
    if (!el && e.target && e.target.closest && e.target.closest('#overlay .anc') && S.sel) el = $('#overlay .mod[data-id="' + cssEscape(S.sel) + '"]')
    if (!el) return null
    const info = ((S.reps[slide().id] || {}).modules || {})[el.dataset.id] || {}
    if (!info.prov || !info.anchors) return null
    const [X, Y] = stagePoint(e)
    let best = null
    for (const a of info.anchors) {
      const p = info.prov[a.key]
      if (!p || !a.box) continue
      const [x, y, w, h] = a.box
      if (X >= x - 3 && X <= x + w + 3 && Y >= y - 3 && Y <= y + h + 3 && (!best || w * h < best.area)) best = { p, area: w * h }
    }
    return best && best.p
  }
  function showProv(e) {
    const t = $('#provTip'), p = provAt(e)
    if (!p || !t) { if (t) t.hidden = true; return }
    t.innerHTML = `<b>${esc(p.head)}</b>${p.src ? `<span>${esc(p.src)}</span>` : ''}${p.refs ? `<span>${esc(p.refs)}</span>` : ''}${p.quote ? `<q>${esc(p.quote)}</q>` : ''}`
    t.hidden = false
    const r = t.getBoundingClientRect()
    const x = Math.min(e.clientX + 16, (win.innerWidth || 1280) - r.width - 8), y = e.clientY + 18 + r.height > (win.innerHeight || 720) - 8 ? e.clientY - r.height - 12 : e.clientY + 18
    t.style.left = Math.max(8, x) + 'px'; t.style.top = Math.max(8, y) + 'px'
  }
  function linkedBullets() { return mods().find((x) => x.type === 'bullets' && x.numbered) }
  function onAnchor(key) {
    const m = mods().find((x) => x.id === S.sel); if (!m) return
    if (S.readMode === 'pin') {
      const pins = (m.pins || []).slice(), i = pins.indexOf(key)
      if (i >= 0) pins.splice(i, 1)
      else { if (pins.length >= 9) { toast('一张图最多 9 个编号', 3000); return } pins.push(key) }
      if (pins.length) m.pins = pins; else delete m.pins
      commit(i >= 0 ? '已取消编号' : `已放编号 ${pins.length}`)
    } else if (S.readMode === 'focus') {
      const f = (m.focus || []).slice(), i = f.indexOf(key)
      if (i >= 0) f.splice(i, 1); else f.push(key)
      if (f.length) m.focus = f; else delete m.focus
      commit(f.length ? `聚焦：亮 ${f.length} 个` : '已取消聚焦')
    } else if (S.readMode === 'crop') {
      const i = S.pick.indexOf(key); if (i >= 0) S.pick.splice(i, 1); else S.pick.push(key)
      renderOverlay()
    }
    renderInspector(); saveNow().then(refreshReports)
  }
  function readSection(m) {
    if (S.readFor !== m.id) { S.readMode = null; S.pick = []; S.readFor = m.id }
    const info = readInfo(m), ans = info.anchors || [], pins = m.pins || []
    const lab = Object.fromEntries(ans.map((a) => [a.key, a.label || a.key]))
    let h = `<div class="sec">读图</div>`
    if (!ans.length) return h + `<div class="msg n">这张图里认不出单个元素（比如大事记简表没有标记），只能整张放。</div>`
    h += `<div class="msg n">认出 ${ans.length} 个元素。放编号：讲课时「先看①」有了落点${m.type === 'figure' ? '；切片：只取几件事，同样的格子里放得更大' : ''}。</div>
      <div class="chips"><button class="c${S.readMode === 'pin' ? ' on' : ''}" id="rdPin">放编号</button>${m.type === 'figure' ? `<button class="c${S.readMode === 'crop' ? ' on' : ''}" id="rdCrop">${m.crop ? '重新切片' : '切片'}</button>` : ''}
      <button class="c${S.readMode === 'focus' ? ' on' : ''}" id="rdFocus">聚焦</button>
      ${m.crop && S.readMode !== 'crop' ? '<button class="c" id="rdUncrop">取消切片</button>' : ''}${m.focus ? '<button class="c" id="rdUnfocus">取消聚焦</button>' : ''}</div>`
    if (S.readMode === 'pin') h += `<div class="msg n">在图上点元素放编号，再点一次取消。</div>`
    if (S.readMode === 'focus') h += `<div class="msg n">在图上点要讲的元素：点中的照常，其余调浅。再点一次取消。</div>`
    else if (m.focus) h += `<div class="msg n">已聚焦 ${m.focus.length} 个元素，其余调浅。</div>`
    if (S.readMode === 'crop') h += `<div class="msg n">在图上点选要保留的元素（已选 ${S.pick.length} 个），再点「只取选中的」。</div>
      <div class="chips"><button class="c" id="rdApply" ${S.pick.length ? '' : 'disabled'}>只取选中的 ${S.pick.length} 个</button><button class="c" id="rdCancel">算了</button></div>`
    if (m.crop && S.readMode !== 'crop') h += `<div class="msg n">已切片：只取 ${m.crop.length} 个元素那一块。</div>`
    if (pins.length) {
      h += pins.map((k, i) => `<div class="pinrow"><span class="n">${i + 1}</span><span class="l" title="${esc(lab[k] || k)}">${esc(lab[k] || '（找不到了）')}</span>
        <button data-pmv="${i}" data-d="-1" ${i ? '' : 'disabled'}>↑</button><button data-pmv="${i}" data-d="1" ${i < pins.length - 1 ? '' : 'disabled'}>↓</button><button data-pdel="${i}">×</button></div>`).join('')
      const b = mods().find((x) => x.type === 'bullets')
      h += `<div class="chips">${!b ? '<button class="c" id="rdGen">生成读图要点</button>' : `<button class="c${b.numbered ? ' on' : ''}" id="rdNum">要点按编号排</button>`}${pins.length > 1 ? `<button class="c" id="rdSplit">按编号拆成 ${pins.length} 页</button>` : ''}</div>`
    }
    return h
  }
  function bindRead(m) {
    const el = $('#insp')
    const onBtn = (id, f) => { const b = $('#' + id, el); if (b) b.onclick = f }
    const redo = (label) => { commit(label); renderInspector(); renderOverlay(); saveNow().then(refreshReports) }
    onBtn('rdPin', () => { S.readMode = S.readMode === 'pin' ? null : 'pin'; renderInspector(); renderOverlay() })
    onBtn('rdCrop', () => {
      if (S.readMode === 'crop') { S.readMode = null; renderInspector(); renderOverlay(); return }
      S.readMode = 'crop'; S.pick = (m.crop || []).slice()
      if (m.crop) { delete m.crop; redo('切片：重新选') } else { renderInspector(); renderOverlay() }
    })
    onBtn('rdCancel', () => { S.readMode = null; S.pick = []; renderInspector(); renderOverlay() })
    onBtn('rdApply', () => { m.crop = S.pick.slice(); S.readMode = null; S.pick = []; redo(`切片：只取 ${m.crop.length} 个元素`) })
    onBtn('rdUncrop', () => { delete m.crop; redo('已取消切片') })
    onBtn('rdFocus', () => { S.readMode = S.readMode === 'focus' ? null : 'focus'; renderInspector(); renderOverlay() })
    onBtn('rdUnfocus', () => { delete m.focus; if (S.readMode === 'focus') S.readMode = null; redo('已取消聚焦') })
    onBtn('rdSplit', () => {
      const i = S.cur, src = S.deck.slides[i], pins = m.pins.slice()
      const ids = new Set(S.deck.slides.map((s) => s.id)); let n = S.deck.slides.length + 1
      const pages = pins.map((k) => {
        const c = JSON.parse(JSON.stringify(src)); while (ids.has('s' + n)) n++; c.id = 's' + n; ids.add(c.id)
        const cm = c.modules.find((x) => x.id === m.id); cm.focus = [k]; return c
      })
      S.deck.slides.splice(i + 1, 0, ...pages); S.cur = i + 1; S.readMode = null
      commit(`全图之后加了 ${pages.length} 页：每页只点亮一个编号`); renderAll(); refreshSlide(); renderInspector()
    })
    onBtn('rdNum', () => { const b = mods().find((x) => x.type === 'bullets'); if (b.numbered) delete b.numbered; else b.numbered = true; redo(b.numbered ? '要点按编号排' : '要点不按编号') })
    onBtn('rdGen', () => {
      const info = readInfo(m), lab = Object.fromEntries((info.anchors || []).map((a) => [a.key, a.label || a.key]))
      const spot = G.place(S.R, mods(), 'bullets', m.x + m.w, m.y)
      if (!spot) { toast('这一页没有空位放要点卡：先把图缩小一点', 4000); return }
      const [x, y, w, hh] = spot
      mods().push({ id: newId(), type: 'bullets', x, y, w, h: hh, heading: '读图', numbered: true, items: (m.pins || []).map((k) => lab[k] || '') })
      redo('已生成读图要点：按编号对好，改成您要讲的话')
    })
    $$('[data-pmv]', el).forEach((b) => (b.onclick = () => {
      const i = +b.dataset.pmv, j = i + +b.dataset.d, pins = m.pins.slice()
      ;[pins[i], pins[j]] = [pins[j], pins[i]]; m.pins = pins
      const bl = linkedBullets()
      if (bl && bl.items && Math.max(i, j) < bl.items.length) { const it = bl.items.slice(); [it[i], it[j]] = [it[j], it[i]]; bl.items = it }
      redo(`编号 ${i + 1} ↔ ${j + 1}`)
    }))
    $$('[data-pdel]', el).forEach((b) => (b.onclick = () => onAnchor(m.pins[+b.dataset.pdel])))
  }
  function updatePageChip() {
    const b = $('#pageCheck'); if (!b || !S.deck) return
    const rep = S.reps[slide().id]
    if (!rep) { b.hidden = true; return }
    const ps = rep.problems || [], ws = rep.warnings || []
    b.hidden = false
    b.classList.toggle('ok', !ps.length && !ws.length)
    b.textContent = !ps.length && !ws.length ? '可以导出' : [ps.length ? ps.length + ' 处要改' : '', ws.length ? ws.length + ' 处请核' : ''].filter(Boolean).join(' · ')
  }
  function renderMsgs() {
    const box = $('#msgs'); if (!box) return
    const rep = S.reps[slide().id]
    const info = (rep && rep.modules && rep.modules[S.sel]) || {}
    box.innerHTML = (info.problems || []).map((x) => `<div class="msg p">${esc(x)}</div>`).join('') +
      (info.warnings || []).map((x) => `<div class="msg w">请核：${esc(x)}</div>`).join('') +
      (info.notes || []).map((x) => `<div class="msg n">${esc(x)}</div>`).join('') || '<div class="msg n">没有问题。</div>'
  }
  function renderInspector(soft) {
    const el = $('#insp'); if (!el || !S.deck) return
    const docActive = wrap.ownerDocument.activeElement
    if (soft && docActive && el.contains(docActive) && /INPUT|TEXTAREA/.test(docActive.tagName)) { renderMsgs(); updatePageChip(); return }
    const m = mods().find((x) => x.id === S.sel)
    updatePageChip()
    const was = wrap.classList.contains('insp-on')
    wrap.classList.toggle('insp-on', !!m)
    if (was !== !!m) raf(() => fit())
    if (!m) {
      const rep = S.reps[slide().id] || {}
      const ps = rep.problems || [], ws = rep.warnings || []
      el.innerHTML = `<div class="ihead">${icon('page')}<span>第 ${S.cur + 1} 页</span><span class="spacer"></span></div>
        <div class="sec">这一页</div><div class="msg n">${mods().length} 个模块。点页面上的卡片编辑它；从左边「卡片」「版式」放进来。</div>
        <div class="sec">检查</div>${ps.map((x) => `<div class="msg p">${esc(x)}</div>`).join('')}${ws.map((x) => `<div class="msg w">请核：${esc(x)}</div>`).join('')}${!ps.length && !ws.length ? '<div class="msg n">这一页可以导出。</div>' : ''}
        <div class="sec">整套</div><div class="msg n">风格：${esc(S.deck.style)}<br>共 ${S.deck.slides.length} 页。</div>`
      return
    }
    const t = T(m.type), fu = G.fusion(S.R, mods())[m.id] || []
    let h = `<div class="ihead">${icon(m.type)}<span>${esc(t.zh)}</span><span class="spacer"></span>
      <button id="dupMod" title="复制 Ctrl+D">${icon('copy')}</button><button id="delMod" title="删除 Delete">${icon('trash')}</button></div>`
    h += `<div class="sec">内容</div>`
    for (const [k, label, kind, opts] of FIELDS[m.type] || []) {
      if (kind === 'seg') {
        h += `<div class="field"><label>${label}</label><div class="chips">${Object.entries(opts).map(([v, z]) =>
          `<button class="c${(m[k] || 'page') === v ? ' on' : ''}" data-set="${k}" data-v="${v}">${z}</button>`).join('')}</div></div>`
      } else if (kind === 'lines') {
        h += `<div class="field"><label>${label}</label><textarea rows="5" data-k="${k}" data-kind="lines">${esc((m[k] || []).join('\n'))}</textarea></div>`
      } else if (kind === 'spec') {
        h += `<div class="field"><label>${label}</label>${m.file && !m.spec ? `<div class="msg n">引用素材 <b>${esc(m.file)}</b>。在这里改会把说明复制进课件，原文件不变。</div>` : ''}<textarea class="code" id="specBox" spellcheck="false">${esc(m.spec ? JSON.stringify(m.spec, null, 1) : '')}</textarea>
          <div class="chips" style="margin-top:6px"><button class="c" id="applySpec">应用</button></div></div>`
      } else {
        const v = m[k] ?? ''
        const kindAttr = kind === 'money' ? ' data-kind="money"' : ''
        h += `<div class="field"><label>${label}</label>${kind === 'textarea' ? `<textarea rows="3" data-k="${k}"${kindAttr}>${esc(v)}</textarea>` : `<input data-k="${k}"${kindAttr} value="${esc(v)}">`}</div>`
      }
    }
    if (m.type === 'figure') h += `<div class="msg n">${m.file ? '图：' + esc(m.file) : '把 assets/ 里的图写进 file，或让 AI 生成。'}</div>`
    if ((m.type === 'chart' || m.type === 'figure') && !isEmpty(m)) h += readSection(m) + provSection(m)
    h += `<div class="sec">外观</div><div class="chips">${Object.entries(S.R.tones).map(([v, z]) => {
      const dis = (v === 'accent' && S.R.no_accent.includes(m.type)) || m.bleed
      return `<button class="c${G.toneOf(S.R, m) === v ? ' on' : ''}" data-tone="${v}" ${dis ? 'disabled' : ''}>${z}</button>`
    }).join('')}</div>`
    if (t.family) {
      h += `<label class="toggle"><span>与相邻的${FAMILY_ZH[t.family] || t.family}卡连成一组${fu.length ? `（现在连着 ${fu.length} 边）` : ''}</span><button class="sw${m.join === false ? '' : ' on'}" id="joinSw" aria-label="连成一组"></button></label>`
    }
    if (m.type === 'chart' || m.type === 'figure') {
      const full = m.w === S.R.grid.COLS && m.h === S.R.grid.ROWS
      h += `<label class="toggle"><span>整页出血（只给占满整页的图）</span><button class="sw${m.bleed ? ' on' : ''}" id="bleedSw" ${full ? '' : 'disabled'} aria-label="整页出血"></button></label>`
    }
    h += `<label class="toggle"><span>锁定（整理时不动、不能拖；别的卡片让位时也绕开它）</span><button class="sw${m.locked ? ' on' : ''}" id="lockSw" aria-label="锁定"></button></label>`
    h += `<div class="sec">位置与大小（格）</div><div class="sz">
      <span>栏</span>${stepper('x', m.x)}<span>宽</span>${stepper('w', m.w)}
      <span>行</span>${stepper('y', m.y)}<span>高</span>${stepper('h', m.h)}</div>
      <div class="msg n">最小 ${t.min[0]}×${t.min[1]}${t.maxh ? `，最多 ${t.maxh} 行高` : ''}。方向键挪一格，Shift + 方向键改大小。</div>`
    h += `<div class="sec">检查</div><div id="msgs"></div>`
    el.innerHTML = h
    bindInspector(m); bindRead(m); renderMsgs()
    const ls = $('#lockSw', el); if (ls) ls.onclick = () => { if (m.locked) delete m.locked; else m.locked = true; commit(m.locked ? '已锁定' : '已解锁'); renderInspector() }
  }
  function bindInspector(m) {
    const el = $('#insp')
    $$('[data-goto]', el).forEach((b) => (b.onclick = () => { S.tab = b.dataset.goto; renderSide() }))
    if (!m) return
    let typing = null
    $$('[data-k]', el).forEach((inp) => {
      const k = inp.dataset.k
      if (inp.dataset.kind === 'money') {
        inp.onchange = () => {
          try {
            const cents = parseYuanToCents(inp.value, '金额')
            m[k] = centsToYuanString(cents)
            inp.value = m[k]
            commit('已改金额')
          } catch (error) { toast(error && error.message ? error.message : '金额格式非法', 4000); inp.value = m[k] ?? '' }
        }
        return
      }
      inp.oninput = () => {
        if (inp.dataset.kind === 'lines') m[k] = inp.value.split('\n').map((s) => s.trim()).filter(Boolean)
        else if (inp.value === '' && k !== 'text') delete m[k]
        else m[k] = inp.value
        clearLater(typing); typing = later(() => commit('已改文字'), 350)
      }
    })
    $$('[data-set]', el).forEach((b) => (b.onclick = () => { m[b.dataset.set] = b.dataset.v; if (b.dataset.v === 'page') delete m.level; commit(); renderInspector() }))
    $$('[data-tone]', el).forEach((b) => (b.onclick = () => {
      if (b.dataset.tone === T(m.type).tone) delete m.tone; else m.tone = b.dataset.tone
      commit('外观：' + S.R.tones[b.dataset.tone]); renderInspector()
    }))
    $$('[data-step]', el).forEach((b) => (b.onclick = () => nudge(m, b.dataset.step, +b.dataset.d)))
    const js = $('#joinSw', el); if (js) js.onclick = () => { if (m.join === false) delete m.join; else m.join = false; commit(m.join === false ? '已拆开' : '已连成一组'); renderInspector() }
    const bs = $('#bleedSw', el); if (bs) bs.onclick = () => { if (m.bleed) delete m.bleed; else { m.bleed = true; delete m.tone } commit(); renderInspector() }
    const dm = $('#dupMod', el); if (dm) dm.onclick = () => dupMod(m)
    const del = $('#delMod', el); if (del) del.onclick = () => delMod(m)
    const ap = $('#applySpec', el); if (ap) ap.onclick = () => {
      try {
        const sp = JSON.parse($('#specBox', el).value)
        m.spec = sp; delete m.file; commit('已应用图表说明'); renderInspector()
      } catch (e) { toast('JSON 写错了：' + e.message, 4000) }
    }
  }

  /* ---------- 编辑动作 ---------- */
  function free(c, skip) { return G.fits(S.R, c) && !mods().some((o) => o.id !== skip && G.overlaps(c, o)) }
  function nudge(m, k, d) {
    const c = Object.assign({}, m, { [k]: m[k] + d })
    if (m.bleed && (k === 'w' || k === 'h')) return
    if (!free(c, m.id)) { toast(k === 'w' || k === 'h' ? '这个方向没空间，或已到最小 / 最大尺寸' : '那边有别的模块，或到页边了'); return }
    m[k] = c[k]; commit(); renderInspector()
  }
  function newId(prefix = 'm') {
    const ids = new Set(mods().map((m) => m.id).concat((slide().parked || []).map((m) => m.id)))
    let n = 1; while (ids.has(prefix + n)) n++; return prefix + n
  }
  function addPart(type, at, extra = {}) {
    const [x0, y0] = at || [0, 0]
    const p = extra.w ? [extra.x, extra.y, extra.w, extra.h] : G.place(S.R, mods(), type, x0, y0)
    if (!p) { toast('这一页放不下了：先删掉或缩小一个模块'); return null }
    const m = Object.assign({ id: newId(), type, x: p[0], y: p[1], w: p[2], h: p[3] }, extra)
    mods().push(m); S.sel = m.id; commit('已放入：' + T(type).zh); renderInspector()
    return m
  }
  function dupMod(m) {
    const p = G.place(S.R, mods(), m.type, m.x + m.w, m.y, m.w, m.h)
    if (!p) return toast('这一页没空位复制了')
    const c = JSON.parse(JSON.stringify(m)); Object.assign(c, { id: newId(), x: p[0], y: p[1], w: p[2], h: p[3] }); delete c.bleed
    mods().push(c); S.sel = c.id; commit('已复制'); renderInspector()
  }
  function delMod(m) {
    slide().modules = mods().filter((x) => x.id !== m.id); S.sel = null; commit('已删除'); renderInspector()
  }
  const TPL_COMPAT = { text: ['text', 'bullets'], bullets: ['bullets', 'text'] }
  const TPL_CONTENT_KEYS = ['text', 'sub', 'kicker', 'items', 'heading', 'value', 'label', 'note', 'source', 'spec', 'file', 'from', 'level', 'tone', 'join', 'bleed', 'law', 'article', 'case_no', 'court', 'cause', 'result', 'point', 'who', 'pins', 'numbered', 'crop', 'locked', 'data', 'part', 'focus', 'sample', 'recipe', 'amount']
  function newIdIn(list, prefix = 'm') { const ids = new Set(list.map((x) => x.id)); let n = 1; while (ids.has(prefix + n)) n++; return prefix + n }
  function applyTemplate(name, newPage) {
    const t = S.R.templates[name]; if (!t) return toast('没有这个组合')
    const slots = JSON.parse(JSON.stringify(t.mods || []))
    if (newPage) {
      const ids = new Set(S.deck.slides.map((s) => s.id)); let n = S.deck.slides.length + 1; while (ids.has('s' + n)) n++
      const out = []
      for (const slot of slots) { slot.id = newIdIn(out, 'm'); out.push(slot) }
      S.deck.slides.splice(S.cur + 1, 0, { id: 's' + n, modules: out }); S.cur++
      S.sel = null; commit('组合：' + t.zh); renderSide(); renderInspector(); return
    }
    const left = JSON.parse(JSON.stringify(mods())).sort((a, b) => a.y - b.y || a.x - b.x)
    const out = []
    for (const slot of slots) {
      const hit = left.find((m) => m.type === slot.type) || left.find((m) => (TPL_COMPAT[slot.type] || []).includes(m.type))
      if (hit) {
        left.splice(left.indexOf(hit), 1)
        for (const k of TPL_CONTENT_KEYS) if (k in hit && k !== 'level') slot[k] = hit[k]
        if ((TPL_COMPAT[slot.type] || []).includes(hit.type)) slot.type = hit.type
        slot.id = hit.id
      } else slot.id = newIdIn(out.concat(left, mods()))
      out.push(slot)
    }
    slide().modules = out
    if (left.length) slide().parked = (slide().parked || []).concat(left)
    S.sel = null; commit('组合：' + t.zh)
    if (left.length) toast(`${left.length} 个模块搬不下，放进了暂存`, 4000)
    renderSide(); renderInspector()
  }

  /* ---------- 拖：卡片 / 现有模块 / 改大小（源 studio.html 原语义） ---------- */
  const MAG = 70
  function stagePoint(e) {
    const r = $('#stage').getBoundingClientRect()
    return [(e.clientX - r.left) / S.scale, (e.clientY - r.top) / S.scale, e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom]
  }
  function startDrag(e, d) {
    e.preventDefault()
    S.drag = Object.assign({ x0: e.clientX, y0: e.clientY, moved: false }, d)
    if (d.kind !== 'resize') {
      const lift = doc.createElement('div'); lift.className = 'lift'; lift.id = 'lift'
      lift.innerHTML = icon(d.type) + esc(d.label || T(d.type).zh)
      wrap.appendChild(lift)
    }
    renderGridlines(); markDragging()
    win.addEventListener('pointermove', onDrag); win.addEventListener('pointerup', endDrag, { once: true })
  }
  function candidate(d, X, Y, inside) {
    const g = S.R.grid, ms = mods()
    if (!inside) return null
    if (d.kind === 'asset') {
      const hit = ms.find((m) => (m.type === 'chart' || m.type === 'figure') && (() => { const [x, y, w, h] = G.px(S.R, m); return X >= x && X <= x + w && Y >= y && Y <= y + h })())
      if (hit) return { fillId: hit.id, m: hit }
    }
    const w = d.w || T(d.type).default[0], h = d.h || T(d.type).default[1]
    const [cx, cy] = G.cellAt(S.R, X - d.gx, Y - d.gy)
    const c = G.clampTo(S.R, { id: d.id || '__new', type: d.type, tone: d.tone, join: d.join, x: cx, y: cy, w, h })
    if (d.free) return ms.some((o) => o.id !== d.id && G.overlaps(c, o)) ? { m: c, bad: true } : { m: c, free: true }
    if (d.type === 'conclusion') {
      const at = attachConclusion(ms, c, d.id)
      if (at) return { m: at.m, attach: at.where }
    }
    if (d.join !== false) {
      const rs = G.runSnap(S.R, ms, c, d.id, 2)
      if (rs) return { m: rs, run: true }
    }
    const others = ms.filter((o) => o.id !== d.id)
    const hits = others.filter((o) => G.overlaps(c, o))
    if (!hits.length) return { m: c }
    if (d.id && hits.length === 1 && hits[0].w === w && hits[0].h === h && hits[0].x === c.x && hits[0].y === c.y) return { m: c, swap: hits[0].id }
    if (hits.length === 1) {
      const o = hits[0]
      const ov = Math.max(0, Math.min(c.x + c.w, o.x + o.w) - Math.max(c.x, o.x)) * Math.max(0, Math.min(c.y + c.h, o.y + o.h) - Math.max(c.y, o.y))
      if (ov >= 0.4 * c.w * c.h && !(c.w === o.w && c.h === o.h)) {
        const opts = [
          Object.assign({}, c, { y: o.y, x: o.x, w: o.w }), Object.assign({}, c, { y: o.y + o.h - c.h, x: o.x, w: o.w }),
          Object.assign({}, c, { x: o.x, y: o.y, h: o.h }), Object.assign({}, c, { x: o.x + o.w - c.w, y: o.y, h: o.h }),
        ].map((t) => ({ t, cost: Math.abs(t.x - c.x) + Math.abs(t.y - c.y) * 1.2 + Math.abs(t.w - c.w) * 0.5 + Math.abs(t.h - c.h) * 0.5 }))
          .sort((a, b) => a.cost - b.cost)
        for (const { t } of opts) {
          const [tmw, tmh] = T(d.type).min
          if (t.w < tmw || t.h < tmh || (T(d.type).maxh && t.h > T(d.type).maxh)) continue
          const pp = pushPlan(others, t)
          if (pp) return { m: t, push: pp, split: true }
        }
      }
    }
    const pushed = pushPlan(others, c)
    if (pushed) return { m: c, push: pushed }
    const p = d.id ? G.freeSpot(S.R, ms, w, h, cx, cy, d.id) : G.place(S.R, ms, d.type, cx, cy, w, h)
    if (!p) return { m: c, bad: true }
    return { m: Object.assign(c, { x: p[0], y: p[1], w: p[2] || w, h: p[3] || h }) }
  }
  function pushPlan(others, c) {
    const plan = {}, hypo = others.map((o) => Object.assign({}, o))
    const hits = hypo.filter((o) => G.overlaps(c, o))
    if (!hits.length || hits.length > 3) return null
    for (const o of hits) {
      if (o.locked) return null
      const [mw, mh] = T(o.type).min, opts = []
      if (c.x > o.x) opts.push({ x: o.x, y: o.y, w: c.x - o.x, h: o.h })
      if (c.x + c.w < o.x + o.w) opts.push({ x: c.x + c.w, y: o.y, w: o.x + o.w - c.x - c.w, h: o.h })
      if (c.y > o.y) opts.push({ x: o.x, y: o.y, w: o.w, h: c.y - o.y })
      if (c.y + c.h < o.y + o.h) opts.push({ x: o.x, y: c.y + c.h, w: o.w, h: o.y + o.h - c.y - c.h })
      const ok = (r) => r.w >= mw && r.h >= mh && (!T(o.type).maxh || r.h <= T(o.type).maxh) && !G.overlaps(r, c) &&
        !hypo.some((q) => q !== o && G.overlaps(Object.assign({}, r), q))
      let best = opts.filter(ok).sort((a, b) => b.w * b.h - a.w * a.h)[0]
      if (!best) {
        const rest = hypo.filter((q) => q !== o).concat([Object.assign({ id: '__c' }, c)])
        const p = G.place(S.R, rest, o.type, o.x, o.y, o.w, o.h)
        if (!p) return null
        best = { x: p[0], y: p[1], w: p[2], h: p[3] }
      }
      Object.assign(o, best); plan[o.id] = best
    }
    return plan
  }
  function attachConclusion(ms, c, skip) {
    const others = ms.filter((o) => o.id !== skip)
    let best = null
    for (const g of others.filter((o) => o.type === 'chart' || o.type === 'figure')) {
      if (g.w < T('conclusion').min[0] || c.x + c.w <= g.x || c.x >= g.x + g.w) continue
      for (const [where, y] of [['上方', g.y - c.h], ['下方', g.y + g.h]]) {
        const t = { id: '__c', type: 'conclusion', x: g.x, y, w: g.w, h: c.h }
        if (Math.abs(c.y - y) > 1 || !G.fits(S.R, t) || others.some((o) => G.overlaps(t, o))) continue
        const dist = Math.abs(c.y - y) + Math.abs(c.x - g.x) * 0.1
        if (!best || dist < best.dist) best = { m: t, where, dist }
      }
    }
    return best
  }
  function drawGuides(c) {
    const ov = $('#overlay'), k = S.scale, g = S.R.grid, d = S.drag
    const [x, y, w, h] = G.px(S.R, c)
    const xs = new Set(), ys = new Set()
    for (const o of mods()) {
      if (o.id === d.id) continue
      const [ox, oy, ow, oh] = G.px(S.R, o)
      for (const v of [x, x + w]) if (Math.abs(v - ox) < 0.5 || Math.abs(v - ox - ow) < 0.5) xs.add(v)
      for (const v of [y, y + h]) if (Math.abs(v - oy) < 0.5 || Math.abs(v - oy - oh) < 0.5) ys.add(v)
    }
    let html = ''
    xs.forEach((v) => (html += `<div class="guide" style="left:${v * k - 0.75}px;top:0;width:1.5px;height:${g.H * k}px"></div>`))
    ys.forEach((v) => (html += `<div class="guide" style="top:${v * k - 0.75}px;left:0;height:1.5px;width:${g.W * k}px"></div>`))
    ov.insertAdjacentHTML('beforeend', html)
  }
  function onDrag(e) {
    const d = S.drag; if (!d) return
    if (!d.moved && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 4) return
    d.moved = true
    const [X, Y, inside] = stagePoint(e)
    const k = S.scale
    if (d.kind === 'resize') return dragResize(d, X, Y)
    d.free = e.ctrlKey || e.metaKey
    const cand = candidate(d, X, Y, inside)
    d.cand = cand
    const lift = $('#lift')
    const w = (d.w || T(d.type).default[0]), h = (d.h || T(d.type).default[1])
    const pxs = G.px(S.R, { x: 0, y: 0, w, h })
    const pw = pxs[2], ph = pxs[3]
    let lx = X - d.gx, ly = Y - d.gy
    if (cand && cand.m && !cand.fillId) {
      const [sx, sy] = G.px(S.R, cand.m)
      const dist = Math.hypot(sx - lx, sy - ly)
      const pull = dist < MAG ? Math.pow(1 - dist / MAG, 2) : 0
      lx += (sx - lx) * pull; ly += (sy - ly) * pull
    }
    if (lift) {
      const r = $('#stage').getBoundingClientRect()
      const scaleLift = d.kind === 'asset' && !(cand && cand.fillId) ? 0.6 : 1
      Object.assign(lift.style, { left: r.left + lx * k + 'px', top: r.top + ly * k + 'px', width: pw * k * scaleLift + 'px', height: ph * k * scaleLift + 'px' })
      if (!inside) Object.assign(lift.style, { left: e.clientX - 60 + 'px', top: e.clientY - 24 + 'px', width: '160px', height: '48px' })
    }
    drawGhost(cand)
  }
  function drawGhost(cand) {
    const ov = $('#overlay')
    ov.querySelectorAll('.ghost,.peer,.gchip,.guide').forEach((x) => x.remove())
    if (!cand) return
    const k = S.scale, st = styleR() || {}, d = S.drag
    if (cand.fillId) {
      const m = cand.m, fu = G.fusion(S.R, mods())
      const [x, y, w, h] = G.cardRect(S.R, m, fu[m.id])
      ov.insertAdjacentHTML('beforeend', `<div class="ghost fill" style="left:${x * k}px;top:${y * k}px;width:${w * k}px;height:${h * k}px;border-radius:${radiusCss(G.corners(fu[m.id], st.R, st.r))}"></div>
        <div class="gchip" style="left:${(x + w / 2) * k}px;top:${y * k}px">放进这张卡</div>`)
      return
    }
    const c = Object.assign({}, cand.m, { id: '__ghost', type: d.type, tone: d.tone, join: d.join })
    const hypo = mods().filter((o) => o.id !== d.id).map((o) => Object.assign({}, o))
    if (cand.swap) { const o = hypo.find((q) => q.id === cand.swap); const src = mods().find((q) => q.id === d.id); if (o && src) { o.x = src.x; o.y = src.y } }
    if (cand.push) for (const [id, r] of Object.entries(cand.push)) { const t = hypo.find((q) => q.id === id); if (t) Object.assign(t, r) }
    hypo.push(c)
    const fu = G.fusion(S.R, hypo)
    const [x, y, w, h] = G.cardRect(S.R, c, fu[c.id])
    let html = `<div class="ghost${cand.bad ? ' bad' : ''}" style="left:${x * k}px;top:${y * k}px;width:${w * k}px;height:${h * k}px;border-radius:${radiusCss(G.corners(fu[c.id], st.R, st.r))}"></div>`
    for (const o of hypo) {
      if (o === c || (!fu[o.id].length && !(cand.push && cand.push[o.id]))) continue
      const before = G.fusion(S.R, mods().filter((q) => q.id !== d.id))[o.id] || []
      if (before.join() === fu[o.id].join() && !cand.swap && !(cand.push && cand.push[o.id])) continue
      const [ox, oy, ow, oh] = G.cardRect(S.R, o, fu[o.id])
      html += `<div class="peer${cand.push && cand.push[o.id] ? ' push' : ''}" style="left:${ox * k}px;top:${oy * k}px;width:${ow * k}px;height:${oh * k}px;border-radius:${radiusCss(G.corners(fu[o.id], st.R, st.r))}"></div>`
    }
    const np = cand.push ? Object.keys(cand.push).length : 0
    const label = cand.bad ? '放不下' : cand.free ? `不吸附 · ${c.w} × ${c.h}` : cand.attach ? `吸在图${cand.attach} · 与图同宽` : cand.swap ? '对调位置' : cand.split ? `一分为二 · ${c.w} × ${c.h}` : np ? `让出位置 · ${np} 张卡片让开` : fu[c.id].length ? `连成一组 · ${c.w} × ${c.h}` : `${c.w} × ${c.h}`
    html += `<div class="gchip${cand.bad ? ' bad' : ''}" style="left:${(x + w / 2) * k}px;top:${y * k}px">${label}</div>`
    ov.insertAdjacentHTML('beforeend', html)
    if (!cand.bad) drawGuides(c)
  }
  function figInfo(m) { return m.type === 'figure' ? (((S.reps[slide().id] || {}).modules || {})[m.id] || {}).fig : null }
  function figFont(f, c) {
    const p = G.px(S.R, c), w = p[2], h = p[3]
    return f.min1 * Math.min((w - 2 * f.pad) / f.w, (h - 2 * f.pad) / f.h)
  }
  function figBest(f, c, axis) {
    const g = S.R.grid, mhMin = T('figure').min[1]
    if (axis === 'w') {
      for (let w = T('figure').min[0]; w <= g.COLS - c.x; w++) {
        const pw = G.px(S.R, { x: 0, y: 0, w, h: 1 })[2], ph = G.px(S.R, c)[3]
        if ((pw - 2 * f.pad) / f.w >= (ph - 2 * f.pad) / f.h) return w
      }
      return g.COLS - c.x
    }
    for (let h = mhMin; h <= g.ROWS - c.y; h++) {
      const ph = G.px(S.R, { x: 0, y: 0, w: 1, h })[3], pw = G.px(S.R, c)[2]
      if ((ph - 2 * f.pad) / f.h >= (pw - 2 * f.pad) / f.w) return h
    }
    return g.ROWS - c.y
  }
  function dragResize(d, X, Y) {
    const m = mods().find((q) => q.id === d.id), g = S.R.grid, step = g.COL + g.GUT
    const dx = Math.round((X - d.sx) / step), dy = Math.round((Y - d.sy) / (g.ROW + g.GUT))
    const o = d.orig, c = Object.assign({ type: m.type }, o)
    if (d.h.includes('e')) c.w = o.w + dx
    if (d.h.includes('s')) c.h = o.h + dy
    if (d.h.includes('w')) { c.x = o.x + dx; c.w = o.w - dx }
    if (d.h.includes('n')) { c.y = o.y + dy; c.h = o.h - dy }
    const f = figInfo(m)
    let best = false
    if (f && c.w > 0 && c.h > 0) {
      const axis = /e|w/.test(d.h) && !/s|n/.test(d.h) ? 'w' : /s|n/.test(d.h) && !/e|w/.test(d.h) ? 'h' : 'w'
      const b = figBest(f, c, axis), cur = axis === 'w' ? c.w : c.h
      if (Math.abs(cur - b) <= 1) {
        const t = Object.assign({}, c)
        if (axis === 'w') { if (d.h.includes('w')) t.x = c.x + c.w - b; t.w = b } else { if (d.h.includes('n')) t.y = c.y + c.h - b; t.h = b }
        if (free(t, m.id)) { Object.assign(c, t); best = true }
      } else best = cur === b
    }
    if (free(c, m.id) && (c.w !== m.w || c.h !== m.h || c.x !== m.x || c.y !== m.y)) {
      Object.assign(m, { x: c.x, y: c.y, w: c.w, h: c.h }); d.changed = true; renderOverlay()
      const el = $('#overlay .mod[data-id="' + cssEscape(m.id) + '"]'); if (el) el.classList.add('sel')
    }
    let msg = `${T(m.type).zh} ${m.w} × ${m.h}`
    if (f) {
      const fs = figFont(f, m), low = fs < 11 - 1e-6
      msg += ` · 最小字 ${fs.toFixed(1)}px${low ? '（低于 11px，投影看不清）' : ''}${best && !low ? ' · 最贴合' : ''}`
      const p = G.px(S.R, m), k = S.scale
      $$('#overlay .gchip.rs').forEach((x_) => x_.remove())
      $('#overlay').insertAdjacentHTML('beforeend', `<div class="gchip rs${low ? ' bad' : ''}" style="left:${(p[0] + p[2] / 2) * k}px;top:${p[1] * k}px">${esc(msg.split(' · ').slice(1).join(' · '))}</div>`)
    }
    status(msg)
  }
  function endDrag(e) {
    win.removeEventListener('pointermove', onDrag)
    const d = S.drag; S.drag = null
    const lift = $('#lift'); if (lift) lift.remove()
    $$('#overlay .ghost,#overlay .peer,#overlay .gchip,#overlay .guide').forEach((x) => x.remove())
    renderGridlines(); markDragging()
    if (!d) return
    if (d.kind === 'resize') { if (d.changed) { commit('已改大小'); renderInspector() } return }
    if (!d.moved) {
      if (d.kind === 'part' && d.scene) applyTemplate(d.scene, true)
      else if (d.kind === 'part') addPart(d.type, null, d.from ? { from: d.from } : {})
      else if (d.kind === 'park') unpark(d, null)
      else {
        const now = Date.now(), again = S.lastTap && S.lastTap.id === d.id && now - S.lastTap.t < 400
        S.lastTap = { id: d.id, t: now }
        S.sel = d.id; renderOverlay(); renderInspector()
        if (again) editFirstField()
      }
      return
    }
    const cand = d.cand
    if (!cand || cand.bad) { if (cand && cand.bad) toast('放不下：这个尺寸找不到空位'); return }
    if (cand.push) for (const [id, r] of Object.entries(cand.push)) { const o = mods().find((q) => q.id === id); if (o) Object.assign(o, r) }
    if (d.kind === 'part') return addPart(d.type, [cand.m.x, cand.m.y], Object.assign({ x: cand.m.x, y: cand.m.y, w: cand.m.w, h: cand.m.h }, d.from ? { from: d.from } : {}))
    if (d.kind === 'park') return unpark(d, cand)
    const m = mods().find((q) => q.id === d.id)
    if (cand.swap) { const o = mods().find((q) => q.id === cand.swap); if (o && m) { const t = [o.x, o.y]; [o.x, o.y] = [m.x, m.y]; [m.x, m.y] = t } }
    Object.assign(m, { x: cand.m.x, y: cand.m.y, w: cand.m.w, h: cand.m.h })
    S.sel = m.id; commit(cand.swap ? '已对调' : cand.push ? '已挪动，旁边的卡片让开了' : '已挪动'); renderInspector()
  }
  function unpark(d, cand) {
    const p = slide().parked[d.idx]; if (!p) return
    const pl = cand ? [cand.m.x, cand.m.y, cand.m.w, cand.m.h] : G.place(S.R, mods(), p.type, 0, 0, p.w, p.h)
    if (!pl) return toast('页面上没空位了')
    slide().parked.splice(d.idx, 1)
    Object.assign(p, { x: pl[0], y: pl[1], w: pl[2], h: pl[3] }); if (!slide().parked.length) delete slide().parked
    if (mods().some((o) => o.id === p.id)) p.id = newId()
    mods().push(p); S.sel = p.id; commit('已从暂存放回'); renderSide(); renderInspector()
  }
  function editFirstField() { const f = $('#insp [data-k]') || $('#specBox'); if (f) { f.focus(); if (f.select) f.select() } }

  /* ---------- 顶栏 / 缩放 / 网格 ---------- */
  function syncGrid() { if (!S.R.gridBase) S.R.gridBase = S.R.grid; S.R.grid = G.geom(S.R.gridBase, S.deck.frame) }
  function renderReserve() {
    const fr = S.deck.frame, el = $('#reserve'), k = S.scale, g = S.R.grid
    const on = fr && fr.mode === 'reserve'
    if (!on) { el.innerHTML = ''; return }
    const [x, y, w, h] = g.BLEED
    el.innerHTML = `<i style="left:0;top:0;right:0;height:${y * k}px"></i><i style="left:0;bottom:0;right:0;height:${(g.H - y - h) * k}px"></i>
      <i style="left:0;top:${y * k}px;width:${x * k}px;height:${h * k}px"></i><i style="right:0;top:${y * k}px;width:${(g.W - x - w) * k}px;height:${h * k}px"></i>
      <b style="left:${x * k}px;top:${y * k}px;width:${w * k}px;height:${h * k}px"></b>`
  }
  function renderAll() {
    syncGrid(); renderReserve(); renderGridlines(); renderOverlay(); renderFilm()
    const ub = $('#undoBtn'), rb = $('#redoBtn'); if (ub) ub.disabled = !S.past.length; if (rb) rb.disabled = !S.future.length
  }
  function applyStyle() {
    wrap.dataset.style = '奇川风'
    const seg = $('#styleSeg')
    if (seg) {
      const names = Object.keys(S.R.styles).filter((s) => S.R.styles[s].builtin !== false)
      seg.innerHTML = names.map((s) => `<button class="ib${s === S.deck.style ? ' on' : ''}" data-st="${esc(s)}">${esc(s)}</button>`).join('')
      $$('[data-st]', seg).forEach((b) => (b.onclick = () => {
        if (S.deck.style === b.dataset.st) return
        S.deck.style = b.dataset.st
        for (const s of S.deck.slides) S.ver[s.id] = (S.ver[s.id] || 0) + 1
        applyStyle(); commit('风格：' + b.dataset.st); renderSide(); saveNow().then(refreshSlide)
      }))
    }
    const dt = $('#deckTitle'); if (dt) dt.value = S.deck.title || ''
  }

  /* ---------- 导出（/command 白名单四命令；DOCX 走现 DOCX 通道；取消无半成品） ---------- */
  function downloadBytes(contentBase64, filename, mime) {
    const bytes = decodeBase64(contentBase64)
    const u = urlApi && typeof urlApi.createObjectURL === 'function' && BlobCtor ? urlApi.createObjectURL(new BlobCtor([bytes], { type: mime || 'application/octet-stream' })) : ''
    const link = doc.createElement('a')
    link.href = u || ('data:' + (mime || 'application/octet-stream') + ';base64,' + contentBase64)
    link.download = filename
    link.click()
    if (u) setTimeout(() => revokeObjectURL(u), 2000)
  }
  async function doExport(format, btn) {
    if (S.exporting) return
    S.exporting = format
    if (btn) btn.disabled = true
    status('导出中…')
    renderSide()
    try {
      await saveNow()
      const r = await callApi('export', { format })
      if (destroyed) return
      if (!r || !r.ok) {
        if (r && r.cancelled) { status('已取消导出'); toast('已取消导出：未产出半成品文件', 4000) }
        else { status('未导出'); toast((r && (r.error || r.message)) || '导出未完成', 5000) }
        return
      }
      if (r.filename && typeof api.download === 'function') {
        const dl = await callApi('download', r.filename)
        if (dl && dl.contentBase64) downloadBytes(dl.contentBase64, dl.filename || r.filename, dl.mime || r.mime)
      }
      status(`已导出 ${r.filename || format}`)
      toast(r.warnings && r.warnings.length ? `已导出。${r.warnings.length} 处请核，各页顶部的「检查」可看` : '已导出', 5000)
    } catch (error) {
      status('未导出'); toast(error && error.message ? error.message : '导出失败', 5000)
    } finally {
      S.exporting = null
      if (btn) btn.disabled = false
      if (!destroyed) renderSide()
    }
  }
  async function cancelExport() {
    if (!S.exporting) return
    status('正在取消导出…')
    try { if (typeof api.cancel === 'function') await api.cancel() } catch (error) { toast(error && error.message ? error.message : '取消失败', 4000) }
  }

  /* ---------- 弹层 ---------- */
  function openPop(anchor, html, w = 320, below = true) {
    const old = $('.pop'); if (old) old.remove()
    const r = anchor.getBoundingClientRect()
    const p = doc.createElement('div'); p.className = 'pop'; p.style.width = Math.min(w, (win.innerWidth || 1280) - 20) + 'px'
    p.innerHTML = html; wrap.appendChild(p)
    p.style.left = Math.max(10, Math.min(r.left, (win.innerWidth || 1280) - w - 10)) + 'px'
    p.style.top = (below ? r.bottom + 6 : Math.max(10, r.top - p.offsetHeight - 6)) + 'px'
    return p
  }
  function openTplPop(anchor) {
    const p = openPop(anchor, `<div class="sec" style="margin-top:0">从版式挑一个，放在新的一页</div>${tplGroups(3)}`, 560)
    $$('[data-tpl]', p).forEach((b) => (b.onclick = () => { p.remove(); applyTemplate(b.dataset.tpl, true) }))
  }
  function newBlankPage() {
    const ids = new Set(S.deck.slides.map((s) => s.id)); let n = S.deck.slides.length + 1; while (ids.has('s' + n)) n++
    S.deck.slides.push({ id: 's' + n, modules: [] }); S.cur = S.deck.slides.length - 1; S.sel = null
    commit('已加一页'); renderAll(); refreshSlide(); renderInspector()
  }

  /* ---------- 事件 ---------- */
  on(wrap, 'pointerdown', (e) => {
    if (e.button !== 0) return
    const anc = e.target.closest && e.target.closest('.anc')
    if (anc) { e.preventDefault(); e.stopPropagation(); return onAnchor(anc.dataset.key) }
    const hEl = e.target.closest && e.target.closest('.h')
    const modEl = e.target.closest && e.target.closest('.mod')
    if (hEl && modEl) {
      const m = mods().find((q) => q.id === modEl.dataset.id); if (!m) return
      const [X, Y] = stagePoint(e)
      return startDrag(e, { kind: 'resize', id: m.id, h: hEl.dataset.h, sx: X, sy: Y, orig: { x: m.x, y: m.y, w: m.w, h: m.h } })
    }
    if (modEl) {
      const m = mods().find((q) => q.id === modEl.dataset.id); if (!m) return
      const [X, Y] = stagePoint(e); const [x, y] = G.px(S.R, m)
      if (m.bleed || m.locked) { S.sel = m.id; renderOverlay(); renderInspector(); if (m.locked) status('这张卡锁定了：在右侧解锁后才能拖'); return }
      return startDrag(e, { kind: 'move', id: m.id, type: m.type, w: m.w, h: m.h, tone: m.tone, join: m.join, gx: X - x, gy: Y - y, label: `${T(m.type).zh} · ${m.w}×${m.h}` })
    }
    const tile = e.target.closest && e.target.closest('.tile')
    if (tile) {
      const t = tile.dataset.part, [dw, dh] = T(t).default
      const ph = G.px(S.R, { x: 0, y: 0, w: dw, h: dh })
      return startDrag(e, { kind: 'part', type: t, gx: ph[2] / 2, gy: ph[3] / 2, from: tile.dataset.from, label: tile.dataset.label, scene: tile.dataset.scene })
    }
    const pk = e.target.closest && e.target.closest('[data-park]')
    if (pk) {
      const p = (slide().parked || [])[+pk.dataset.park]; if (!p) return
      const ph = G.px(S.R, p)
      return startDrag(e, { kind: 'park', idx: +pk.dataset.park, type: p.type, w: p.w, h: p.h, gx: ph[2] / 2, gy: ph[3] / 2 })
    }
    if (e.target.closest && e.target.closest('#stage') && S.sel) { S.sel = null; renderOverlay(); renderInspector() }
  })
  on(wrap, 'click', (e) => {
    const tb = e.target.closest && e.target.closest('.rbtn[data-tab]')
    if (tb) {
      if (S.tab === tb.dataset.tab && !wrap.classList.contains('noside')) wrap.classList.add('noside')
      else { wrap.classList.remove('noside'); S.tab = tb.dataset.tab; renderSide() }
      raf(() => fit()); return
    }
    const tp = e.target.closest && e.target.closest('[data-tpl]')
    if (tp) { if (tp.closest('.pop')) { const pp = tp.closest('.pop'); pp.remove(); return } return applyTemplate(tp.dataset.tpl, false) }
    const dup = e.target.closest && e.target.closest('[data-dup]')
    if (dup) {
      e.stopPropagation(); const i = +dup.dataset.dup, c = JSON.parse(JSON.stringify(S.deck.slides[i]))
      const ids = new Set(S.deck.slides.map((s) => s.id)); let n = S.deck.slides.length + 1; while (ids.has('s' + n)) n++; c.id = 's' + n
      S.deck.slides.splice(i + 1, 0, c); S.cur = i + 1; S.sel = null; commit('已复制这一页'); renderAll(); refreshSlide(); return renderInspector()
    }
    const del = e.target.closest && e.target.closest('[data-del]')
    if (del) {
      e.stopPropagation(); if (S.deck.slides.length === 1) return toast('至少留一页')
      S.deck.slides.splice(+del.dataset.del, 1); S.cur = Math.min(S.cur, S.deck.slides.length - 1); S.sel = null
      commit('已删除这一页'); renderAll(); refreshSlide(); return renderInspector()
    }
    const th = e.target.closest && e.target.closest('.thumb')
    if (th) { S.cur = +th.dataset.i; S.sel = null; renderAll(); refreshSlide(); renderInspector(); return }
    const ap = e.target.closest && e.target.closest('#addPage')
    if (ap) return newBlankPage()
    const sf = e.target.closest && e.target.closest('[data-scene-fill]')
    if (sf) return applyTemplate(sf.dataset.sceneFill, false)
    if (!e.target.closest || !e.target.closest('.pop')) { const pp = $('.pop'); if (pp) pp.remove() }
  })
  on(wrap, 'keydown', (e) => {
    const docActive = wrap.ownerDocument.activeElement
    if (docActive && /INPUT|TEXTAREA|SELECT/.test(docActive.tagName || '')) return
    const mod = e.ctrlKey || e.metaKey
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); return e.shiftKey ? redo() : undo() }
    if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); return redo() }
    if (mod && (e.key === '=' || e.key === '+')) { e.preventDefault(); return zoomStep(1) }
    if (mod && e.key === '-') { e.preventDefault(); return zoomStep(-1) }
    if (mod && e.key === '0') { e.preventDefault(); return setZoom(1) }
    if (e.key === 'g' || e.key === 'G') { S.grid = !S.grid; const gb = $('#gridBtn'); if (gb) gb.classList.toggle('on', S.grid); return renderGridlines() }
    if (e.key === 'PageDown') { S.cur = Math.min(S.cur + 1, S.deck.slides.length - 1); S.sel = null; renderAll(); refreshSlide(); return renderInspector() }
    if (e.key === 'PageUp') { S.cur = Math.max(S.cur - 1, 0); S.sel = null; renderAll(); refreshSlide(); return renderInspector() }
    const m = mods().find((q) => q.id === S.sel); if (!m) return
    if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); return dupMod(m) }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); return delMod(m) }
    if (e.key === 'Escape') { S.sel = null; renderOverlay(); return renderInspector() }
    const dirs = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
    if (dirs) {
      e.preventDefault()
      if (e.shiftKey) { if (dirs[0]) nudge(m, 'w', dirs[0]); else nudge(m, 'h', dirs[1]) }
      else if (dirs[0]) nudge(m, 'x', dirs[0]); else nudge(m, 'y', dirs[1])
    }
  })
  const onResize = () => { if (!destroyed && S.deck) fit() }
  win.addEventListener('resize', onResize)
  listeners.push(() => win.removeEventListener('resize', onResize))

  /* 静态按钮与事件（源 studio.html 的绑定改写为 root 内） */
  const bind = (sel, ev, fn) => { const el = $(sel); if (el) el.addEventListener(ev, fn) }
  bind('#undoBtn', 'click', undo)
  bind('#redoBtn', 'click', redo)
  bind('#gridBtn', 'click', () => { S.grid = !S.grid; $('#gridBtn').classList.toggle('on', S.grid); renderGridlines() })
  bind('#zoomIn', 'click', () => zoomStep(1))
  bind('#zoomOut', 'click', () => zoomStep(-1))
  bind('#zoomFit', 'click', () => setZoom(1))
  bind('#exportBtn', 'click', () => doExport('pptx', $('#exportBtn')))
  bind('#newPageBtn', 'click', (e) => { e.stopPropagation(); openTplPop(e.currentTarget) })
  bind('#helpBtn', 'click', () => toast('拖：吸到格子（按住 Ctrl / ⌘ 不吸附、不推挤）· 方向键：挪一格 · Shift+方向键：改大小 · Ctrl+D：复制 · Delete：删除 · Ctrl+Z / Ctrl+Shift+Z：撤销 / 重做 · G：网格 · PageUp/PageDown：翻页 · Ctrl+= / Ctrl+- / Ctrl+0：放大 / 缩小 / 适应窗口', 8000))
  bind('#deckTitle', 'change', (e) => { S.deck.title = e.target.value.trim() || '未命名课件'; commit('已改标题') })
  bind('#pageCheck', 'click', (e) => {
    e.stopPropagation()
    const rep = S.reps[slide().id] || {}, ps = rep.problems || [], ws = rep.warnings || []
    openPop(e.currentTarget, `<div class="sec" style="margin-top:0">第 ${S.cur + 1} 页 · 检查</div>` +
      (ps.map((x) => `<div class="msg p">${esc(x)}</div>`).join('') + ws.map((x) => `<div class="msg w">请核：${esc(x)}</div>`).join('') || '<div class="msg n">这一页可以导出。</div>'), 360)
  })
  const stagewrapEl = $('#stagewrap')
  if (stagewrapEl) stagewrapEl.addEventListener('wheel', (e) => {
    if (!(e.ctrlKey || e.metaKey)) return
    e.preventDefault(); setZoom(S.zoom * Math.pow(1.0018, -e.deltaY), e.clientX, e.clientY)
  }, { passive: false })
  const overlayEl = $('#overlay')
  if (overlayEl) {
    overlayEl.addEventListener('mousemove', showProv)
    overlayEl.addEventListener('mouseleave', () => { const t = $('#provTip'); if (t) t.hidden = true })
    overlayEl.addEventListener('pointerdown', () => { const t = $('#provTip'); if (t) t.hidden = true }, true)
  }
  /* 页面条拖动排序（源 studio.html 的 HTML5 拖放） */
  let dragPage = null
  on(wrap, 'dragstart', (e) => { const t = e.target.closest && e.target.closest('.thumb'); if (t) dragPage = +t.dataset.i })
  on(wrap, 'dragover', (e) => { const t = e.target.closest && e.target.closest('.thumb'); if (t && dragPage !== null) { e.preventDefault(); t.classList.add('dragover') } })
  on(wrap, 'dragleave', (e) => { const t = e.target.closest && e.target.closest('.thumb'); if (t) t.classList.remove('dragover') })
  on(wrap, 'drop', (e) => {
    const t = e.target.closest && e.target.closest('.thumb'); if (!t || dragPage === null) return
    e.preventDefault(); const to = +t.dataset.i; const [s] = S.deck.slides.splice(dragPage, 1); S.deck.slides.splice(to, 0, s)
    S.cur = to; dragPage = null; commit('已调整页序')
  })

  /* ---------- 启动与销毁 ---------- */
  let booted = false
  const ready = Promise.resolve().then(async () => {
    const st = await callApi('open')
    if (destroyed) return
    if (!st || !st.deck || !st.rules) throw new Error('课件接口没有返回 deck/rules')
    S.deck = st.deck; S.R = st.rules; S.snap = JSON.stringify(S.deck); S.synced = S.snap
    S.seen = { deck: st.mtime, brand: 0 }
    syncGrid(); applyStyle(); renderSide(); fit(); renderAll(); renderInspector()
    await refreshSlide(); refreshReports()
    status('就绪 · 自动保存')
    booted = true
  })
  ready.catch((error) => { if (!destroyed) { status('载入失败'); toast((error && error.message) || '课件载入失败', 6000) } })

  function destroy() {
    if (destroyed) return
    destroyed = true
    for (const off of listeners.splice(0)) off()
    win.removeEventListener('pointermove', onDrag)
    for (const id of timers) clearTimeout(id)
    timers.clear()
    for (const sm of [SVGC, SVGD, SVGL]) sm.clear()
    try { styleEl.remove() } catch (e) {}
    if (wrap.parentNode) wrap.parentNode.removeChild(wrap)
  }
  return {
    ready,
    destroy,
    refresh: () => { if (S.deck) { applyStyle(); renderSide(); renderAll(); refreshSlide(); refreshReports(); renderInspector() } },
    state: () => S,
    idle: () => apiChain.then(() => undefined, () => undefined),
    save, commit, undo, redo,
    isBooted: () => booted,
  }
}
