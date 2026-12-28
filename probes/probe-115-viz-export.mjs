#!/usr/bin/env node
/**
 * probe-115-viz-export — #115 viz 渲染插件建包验收探针（时间线/关系图/流程图
 * 三图型合成数据渲染+五格式导出；#108 可视化面施工落点）。
 *
 * 票面（#115 DoD）：①三图型（时间线/关系图/流程图）合成数据渲染+导出（探针）；
 * ②五件套门禁绿（本探针之外的 gate 面）；③#112 打卡。
 * 落点列：plugins/dsh-engine/viz/ 四件套；plugins.json 池清单追加（11→12）；
 * 工具出线走既有链（render_timeline/render_relation_graph/render_flowchart
 * EXACT-NAME）；输出落工件目录；I-1 路由表不动（零 HTTP 面，inject 仅 tools）。
 *
 * 断言分相：
 *   M  挂载段：真宿主 mountFromManifest 全链（12 包在树=11+viz #115）；viz
 *      模块 juscite.bridge.juscite-viz 3 工具落 ToolDecl；三名经
 *      registerToolNames EXACT-NAME 出线（全池 58 名=55+viz 3）；策略随出线
 *      （缺省 on-request=过审批门）；零 HTTP 面（G2 柜台无 /api/juscite-viz/*，
 *      全池路由保持 60）；工件目录=JUSCITE_VIZ_DIR env 注入面。
 *   T  时间线段：合成购销合同纠纷 7 事件（入参乱序）→ 五格式全出；svg 事件
 *      按日期升序（index 断言）+中轴圆点 7；drawio 顶点 8（7 节点+图题）；
 *      vsdx 形状 7；mmd=timeline 指令词+事件序；同输入两次调用结果 JSON 与
 *      五文件逐字节一致（确定性）；文件名=内容寻址 hash8。
 *   G  关系段：合成当事人关系 8 实体 10 关系 → svg 节点 8（rx=10）+边线 10
 *      +标签在画；drawio 顶点 9/边 10；kind 闭集着色（person 蓝 #3D6FB4 在
 *      画）；counts 恰等。
 *   F  流程段：合成诉讼流程 5 步+decision 2 侧支 → svg 菱形 1+箭头多边形 4
 *      （恰 5 polygon）+侧支盒 2；mmd decision {}+-->|"上诉"|+起点 Stadium；
 *      drawio 顶点 8/边 6；counts 恰等。
 *   V  vsdx 结构段（合成三图共用核）：OPC 首件=[Content_Types].xml；part 集
 *      恰六件；EOCD 条目数=6；page1.xml 形状计数随图型恰等；document.xml
 *      VisioDocument 根在位。（真 Visio/LibreOffice 打开验证=具名残项。）
 *   R  mermaid 回投段：三图 mmd 首词 ∈ {timeline, flowchart}，且两指令词均在
 *      壳 MermaidDiagram.tsx 指令词闭集内（回投在役面静态核验）。
 *   X  负向段：formats 闭集外（png）400；formats 重复 400；空 events 400；
 *      假日期（2024-02-30）400 具名「不是真实日历日」；事件超限（101>100）
 *      400；关系图未知引用 400 具名；自环 400；实体 id 重复 400；实体超限
 *      （61>60）400；kind 闭集外 400；分支超限（5>4）400；空 steps 400；步骤
 *      id 重复 400。
 *   D2 退役段：disposeAll 逆序退役 → ToolDecl 摘除 + staging 清理。
 *
 * 口径：进程内（真实 dist DshPluginHost/ModuleHost/Store/EventBus/ApprovalGate，
 * 零端口零配额）；测试一律合成材料（图数据为合成购销合同/当事人/流程，非真
 * 案数据）；DSH_HOME/JUSCITE_* 九键全部重定向临时目录（真实 ~/.dsh 零接触）。
 * 运行：node probes/probe-115-viz-export.mjs
 * （全绿 exit 0；破线 exit 1）。
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, normalize } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ensureAbiCompatibleNode, EXPECTED_MODULES, makeChecks } from './rig.mjs';
import { sceneFromSvg } from '../plugins/dsh-engine/cases/viz/scene.js';

ensureAbiCompatibleNode();

const REPO = normalize(fileURLToPath(new URL('..', import.meta.url)));
const DIST = join(REPO, 'runtime', 'dist');
const POOL_MANIFEST = join(REPO, 'plugins', 'dsh-engine', 'plugins.json');
const SHELL_MERMAID_TSX = join(REPO, 'shell-source', 'src', 'renderer', 'src', 'components', 'chat', 'MermaidDiagram.tsx');

if (!existsSync(join(DIST, 'host', 'dsh', 'host.js'))) {
  console.error('FAIL: runtime/dist/host/dsh/host.js not found; build first (npm run build in runtime/)');
  process.exit(1);
}
if (!existsSync(join(REPO, 'plugins', 'dsh-engine', 'cases', 'viz', 'index.js'))) {
  console.error(`FAIL: plugins/dsh-engine/cases/viz/index.js not found at ${join(REPO, 'plugins', 'dsh-engine', 'cases', 'viz')}`);
  process.exit(1);
}

const { check, finish } = makeChecks();
const imp = (p) => import(pathToFileURL(join(DIST, p)).href);

const { openStore } = await imp('store/db.js');
const { EventBus } = await imp('server/events.js');
const { ApprovalGate } = await imp('server/approval-gate.js');
const { UserInputGate } = await imp('server/user-input-gate.js');
const { DshPluginHost } = await imp('host/dsh/host.js');

// ------------------------------------------------------------ env 重定向 ----

const ROOT = mkdtempSync(join(tmpdir(), 'juscite-p115-probe-'));
const DSH_HOME = join(ROOT, 'dsh-home');
const VIZ_DIR = join(ROOT, 'viz-artifacts');
const ENV_KEYS = ['DSH_HOME', 'JUSCITE_DATA_DIR', 'JUSCITE_DOCS_DB', 'JUSCITE_CASES_DB', 'JUSCITE_REDACTION_DB', 'JUSCITE_RESEARCH_DIR', 'JUSCITE_SKILLS_DIR', 'JUSCITE_SKILL_MARKET', 'JUSCITE_SKILL_TRASH', 'JUSCITE_VIZ_DIR'];
  // #124 案件域搬迁批1a（2026-11-25）：cases 插件证据面按 JUSCITE_DATA_DIR 定位存储（serve-entry 生产注入；进程内宿主探针同款种子通道，probe-122 env 种子先例）——缺省 fail-closed 具名拒开第二份数据面。

const ENV_SAVED = new Map(ENV_KEYS.map((key) => [key, process.env[key]]));
for (const [key, value] of [
  ['DSH_HOME', DSH_HOME],
  ['JUSCITE_DATA_DIR', join(ROOT, 'runtime-data')],
  ['JUSCITE_DOCS_DB', join(ROOT, 'docs-data', 'docs.db')],
  ['JUSCITE_CASES_DB', join(ROOT, 'plugin-cases.db')],
  ['JUSCITE_REDACTION_DB', join(ROOT, 'plugin-redaction.db')],
  ['JUSCITE_RESEARCH_DIR', join(ROOT, 'plugin-research')],
  ['JUSCITE_SKILLS_DIR', join(DSH_HOME, 'skills')],
  ['JUSCITE_SKILL_MARKET', join(DSH_HOME, 'skill-market')],
  ['JUSCITE_SKILL_TRASH', join(DSH_HOME, 'skill-trash')],
  ['JUSCITE_VIZ_DIR', VIZ_DIR],
]) process.env[key] = value;

const cleanup = () => {
  for (const [key, value] of ENV_SAVED) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try { rmSync(ROOT, { recursive: true, force: true }); } catch { /* disposable */ }
};
process.on('exit', cleanup);

// ----------------------------------------------------------- rig（真宿主）----

const dataDir = mkdtempSync(join(tmpdir(), 'juscite-p115-host-'));
process.on('exit', () => { try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* disposable */ } });
const store = openStore(dataDir);
const bus = new EventBus(store);
const gate = new ApprovalGate(store, bus, { timeoutMs: 120_000 });
const userInputGate = new UserInputGate();
const externalNames = [];
const externalPolicies = [];
const host = new DshPluginHost({
  dataDir,
  store,
  bus,
  gate,
  userInputGate,
  approvalPolicy: 'auto',
  registerToolNames: (names) => externalNames.push(...names),
  registerToolPolicies: (policies) => { for (const [k, v] of policies) externalPolicies.push([k, v]); },
});

let turnSeq = 0;
const mkThread = () => {
  const id = `thread_p115_${++turnSeq}`;
  store.createThread({ id, title: id, status: 'idle', mode: 'agent' });
  store.createTurn({ id: `turn_${id}`, thread_id: id, status: 'running' });
  return { threadId: id, turnId: `turn_${id}`, mode: 'agent', callId: `c_${turnSeq}` };
};

const VIZ_MODULE = 'juscite.bridge.juscite-cases';
const VIZ_TOOLS = ['render_timeline', 'render_relation_graph', 'render_flowchart'];
const ALL_FORMATS = ['svg', 'html', 'drawio', 'vsdx', 'mmd'];

const toolRun = async (module, name, args) => {
  const decl = host.moduleHost().toolsOf(module).find((t) => t.name === name);
  if (!decl) throw new Error(`tool ${name} not found on ${module}`);
  return decl.run(args, mkThread());
};
const toolErr = async (module, name, args) => {
  try {
    await toolRun(module, name, args);
    return { __err: undefined };
  } catch (err) {
    return { __err: String((err)?.message ?? err), status: err?.vizStatus };
  }
};
const fileOf = (result, format) => result.files.find((f) => f.format === format).path;
const bytesOf = (result, format) => readFileSync(fileOf(result, format));

/** 极简 ZIP 中央目录读取（探针侧只读核；stored 条目）。 */
function vsdxCentralNames(buf) {
  let i = buf.length - 22;
  while (i >= 0 && buf.readUInt32LE(i) !== 0x06054b50) i--;
  if (i < 0) throw new Error('EOCD not found');
  const count = buf.readUInt16LE(i + 10);
  let off = buf.readUInt32LE(i + 16);
  const names = [];
  for (let k = 0; k < count; k++) {
    const nameLen = buf.readUInt16LE(off + 28);
    names.push(buf.slice(off + 46, off + 46 + nameLen).toString('utf8'));
    off += 46 + nameLen + buf.readUInt16LE(off + 30) + buf.readUInt16LE(off + 32);
  }
  return names;
}
function vsdxEntry(buf, name) {
  let i = buf.length - 22;
  while (i >= 0 && buf.readUInt32LE(i) !== 0x06054b50) i--;
  const count = buf.readUInt16LE(i + 10);
  let off = buf.readUInt32LE(i + 16);
  for (let k = 0; k < count; k++) {
    const nameLen = buf.readUInt16LE(off + 28);
    const n = buf.slice(off + 46, off + 46 + nameLen).toString('utf8');
    const size = buf.readUInt32LE(off + 24);
    const lho = buf.readUInt32LE(off + 42);
    const lnameLen = buf.readUInt16LE(lho + 26);
    const lextraLen = buf.readUInt16LE(lho + 28);
    if (n === name) return buf.slice(lho + 30 + lnameLen + lextraLen, lho + 30 + lnameLen + lextraLen + size).toString('utf8');
    off += 46 + nameLen + buf.readUInt16LE(off + 30) + buf.readUInt16LE(off + 32);
  }
  throw new Error(`entry not found: ${name}`);
}

// ------------------------------------------------------------- M 挂载段 ----

console.log('[p115] M 挂载段');
{
  const report = await host.mountFromManifest(POOL_MANIFEST);
  check('M1/清单装配', '9 域真池精确匹配（butler/cases/docs/flow/knowledge/legal/schedule-links/skills/workspace），全部 started / failed=0 / skipped=0',
    JSON.stringify(report.started.map((r) => r.module).sort()) === JSON.stringify(EXPECTED_MODULES)
    && new Set(report.started.map((r) => r.module)).size === 9 && report.failed.length === 0 && report.skipped.length === 0,
    JSON.stringify({ expected: EXPECTED_MODULES, started: report.started.map((r) => r.module), failed: report.failed.map((r) => r.reason) }));
  check('M2/viz模块名', 'viz 合并入 cases 模块 = juscite.bridge.juscite-cases 在 started',
    report.started.some((r) => r.module === VIZ_MODULE),
    report.started.map((r) => r.module).join(','));

  const allVizTools=['render_timeline','render_relation_graph','render_flowchart','get_case_visualization','propose_case_visual_update','viz_run','viz_status','viz_check']
  const vizTools = host.moduleHost().toolsOf(VIZ_MODULE).map((t) => t.name).filter((n) => allVizTools.includes(n));
  console.log('POOL_OWNER_COUNTS=' + JSON.stringify({ tools: Object.fromEntries(report.started.map(row => [row.module, host.moduleHost().toolsOf(row.module).length])), routes: host.connectionFetchRoutesList().reduce((counts, route) => { const key = route.path.split('/')[2]; counts[key] = (counts[key] || 0) + 1; return counts }, {}) }));
  check('M3/viz八工具', '原三工具、案件图与 NLV 工具逐名由 juscite.bridge.juscite-cases 注册',
    JSON.stringify(vizTools.sort())===JSON.stringify(allVizTools.sort()),vizTools.join(','))
  check('M4/出线面', 'viz 八工具与全池 363 个注册工具（362 唯一名 + workspace/docs 双端登记 evidence_list）',
    allVizTools.every(n=>externalNames.filter(x=>x===n).length===1) && externalPolicies.some(([k,p])=>k==='viz_check'&&p==='auto') && externalNames.filter(x=>x==='evidence_get_page_index').length===1 &&
    externalNames.length===363 && new Set(externalNames).size===362 && externalNames.filter(x=>x==='evidence_list').length===2 && ['docx_redact_preview','docx_redact_apply','pdf_outline','extract_run_start','extract_run_status'].every(n=>externalNames.filter(x=>x===n).length===1),
    'pool='+externalNames.length)
  check('M5/策略面', '#115 三新工具策略随出线（缺省 on-request=写面过审批门的宿主口径）',
    VIZ_TOOLS.every((n) => externalPolicies.some(([k, p]) => k === n && p === 'on-request')),
    JSON.stringify(VIZ_TOOLS.map((n) => externalPolicies.find(([k]) => k === n))));
  const routes=host.connectionFetchRoutesList().filter(r=>r.path.startsWith('/api/juscite-viz/')).map(r=>r.path.slice('/api/juscite-viz/'.length)+' '+r.methods.join(',')).sort()
  check('M6/vizHTTP面', '27 条 viz 路由逐名逐法（含 client-bundle 懒加载路由、courseware 四路由与 factboard 两路由），全池合计 2569 条',
    JSON.stringify(routes)===JSON.stringify(['artifact GET,HEAD','artifacts GET,HEAD','backup-scope GET,HEAD','cancel POST','client-bundle GET,HEAD','render POST',
    'case-graph/get POST','case-graph/save POST','case-graph/proposals POST','case-graph/resolve POST','case-graph/restore POST','case-graph/export POST',
    'courseware/artifact GET,HEAD','courseware/command POST','courseware/start POST','courseware/status GET,HEAD,POST',
    'factboard/runs GET,HEAD','factboard/save POST',
    'viz-run/start POST','viz-run/cancel POST','viz-run/status GET','viz-run/artifact GET','viz-timeline/start POST','viz-timeline/command POST','viz-timeline/status GET,POST','viz-timeline/artifact GET,POST','charts POST'].sort()) &&
    ['catalog','pages','read-error','layer','excerpts','split','merge','reclassify','batch'].every(op=>
      host.connectionFetchRoutesList().filter(r=>r.path==='/api/juscite-cases/materials/'+op&&r.methods.join(',')==='POST').length===1) &&
    ['docx/redact-preview','docx/redact-apply','annotations/outline-ingest'].every(path=>host.connectionFetchRoutesList().filter(r=>r.path==='/api/juscite-docs/'+path&&r.methods.join(',')==='POST').length===1) &&
    ['extracts/fieldsets','extracts/runs','extracts/runs/item','extracts/runs/clone','extracts/runs/cancel','extracts/runs/resume','extracts/cells/review','extracts/cells/manual','extracts/cells/retry'].every(path=>host.connectionFetchRoutesList().filter(r=>r.path==='/api/juscite-docs/'+path).length===1) &&
    host.connectionFetchRoutesList().length === 2569,
    JSON.stringify({routes,total:host.connectionFetchRoutesList().length}));
}

// ------------------------------------------------------------- T 时间线段 ----

const TIMELINE_INPUT = {
  title: '购销合同纠纷时间线',
  events: [
    { date: '2024-06-01', title: '提起诉讼', note: '向区法院递交起诉状' },
    { date: '2024-01-15', title: '签订购销合同', note: '约定 60 日内付款' },
    { date: '2024-03-01', title: '交付设备', note: '经验收合格' },
    { date: '2024-04-10', title: '付款届满未付', note: '' },
    { date: '2024-05-20', title: '书面催告', note: '限十日内付款' },
    { date: '2024-08-05', title: '开庭审理', note: '承办法官:王五' },
    { date: '2024-09-12', title: '一审判决', note: '支持本金及利息' },
  ],
};
let tl1; let tl2; let g1; let g2; let f1; let f2;
console.log('[p115] T 时间线段（render_timeline）');
{
  tl1 = await toolRun(VIZ_MODULE, 'render_timeline', { ...TIMELINE_INPUT, formats: ALL_FORMATS });
  tl2 = await toolRun(VIZ_MODULE, 'render_timeline', { ...TIMELINE_INPUT, formats: ALL_FORMATS });
  check('T1/五格式全出', '五格式（svg/html/drawio/vsdx/mmd）各恰一工件，dir=JUSCITE_VIZ_DIR',
    tl1?.files?.length === 5 && ALL_FORMATS.every((f) => tl1.files.some((x) => x.format === f)) && tl1.dir === VIZ_DIR,
    JSON.stringify(tl1?.files?.map((f) => f.format)));
  check('T2/内容寻址', '文件名=<type>-<hash8>.<ext>，两次调用同 hash 同路径（同图=同文件基名）',
    tl1?.hash?.length === 8 && tl1?.diagram === 'timeline'
    && tl1.files.every((f) => f.path.includes(`timeline-${tl1.hash}.`))
    && JSON.stringify(tl1) === JSON.stringify(tl2),
    `hash=${tl1?.hash}`);
  const svg = bytesOf(tl1, 'svg').toString('utf8');
  const orderOk = ['签订购销合同', '交付设备', '付款届满', '书面催告', '提起诉讼', '开庭审理', '一审判决']
    .every((w, i, arr) => i === 0 || svg.indexOf(arr[i - 1]) < svg.indexOf(w)) && svg.indexOf('签订购销合同') >= 0;
  check('T3/日期升序', '入参乱序 → svg 事件按日期升序排布（01-15 签订 → 09-12 判决，逐对 index 断言）',
    orderOk, '签订<交付<届满<催告<起诉<开庭<判决');
  check('T4/svg结构', 'svg：中轴圆点恰 7（每事件一 circle）+viewBox+xmlns 在位',
    (svg.match(/<circle /g) ?? []).length === 7 && svg.includes('viewBox=') && svg.includes('xmlns="http://www.w3.org/2000/svg"'),
    `circles=${(svg.match(/<circle /g) ?? []).length}`);
  const drawio = bytesOf(tl1, 'drawio').toString('utf8');
  check('T5/drawio面', 'drawio：所有SVG文字/卡片/轴点均为可编辑顶点，连接线完整保留',
    drawio.includes('<mxGraphModel') && drawio.includes('</mxfile>') && (drawio.match(/vertex="1"/g) ?? []).length === sceneFromSvg(svg).filter(item => item.tag !== 'line').length - 1 && (drawio.match(/edge="1"/g) ?? []).length === sceneFromSvg(svg).filter(item => item.tag === 'line').length,
    `v=${(drawio.match(/vertex="1"/g) ?? []).length}`);
  const vsdx = bytesOf(tl1, 'vsdx');
  const page1 = vsdxEntry(vsdx, 'visio/pages/page1.xml');
  check('T6/vsdx形状', 'vsdx：每个SVG母版元素对应一个可编辑形状，包含文字和轴线',
    (page1.match(/<Shape ID=/g) ?? []).length === sceneFromSvg(svg).length,
    `shapes=${(page1.match(/<Shape ID=/g) ?? []).length}`);
  const mmd = bytesOf(tl1, 'mmd').toString('utf8');
  check('T7/mmd面', 'mmd=timeline 指令词起 + 事件序与 svg 同序 + 分节冒号保留而正文半角冒号转义全角（timeline : 分节不破：承办法官:王五→承办法官：王五）',
    mmd.startsWith('timeline\n') && mmd.indexOf('签订购销合同') < mmd.indexOf('交付设备') && mmd.includes(': 提起诉讼')
    && mmd.includes('承办法官：王五') && !mmd.includes('承办法官:王五'),
    JSON.stringify(mmd.split('\n').slice(0, 9)));
  const html = bytesOf(tl1, 'html').toString('utf8');
  check('T8/html自包含', 'html：内嵌 <svg>+mermaid 源码块+零外链资源（script/link/img src= 零命中——M21 离线纪律）',
    html.includes('<svg') && html.includes('<pre><code>') && !/<script[^>]*src=/.test(html) && !/<link[^>]*href=/.test(html) && !/<img[^>]*src=/.test(html),
    `bytes=${bytesOf(tl1, 'html').length}`);
  check('T9/确定性×2', '同输入两次调用：结果 JSON 逐字节一致 + 五工件逐字节一致（零时间戳/零随机）',
    ALL_FORMATS.every((f) => bytesOf(tl1, f).equals(bytesOf(tl2, f))),
    ALL_FORMATS.map((f) => `${f}:${bytesOf(tl1, f).length}B`).join(' '));
  check('T10/counts', 'counts.events=7（恰等入参去重前长度）', tl1?.counts?.events === 7, JSON.stringify(tl1?.counts));
  {
    // T11 缺省目录行为：JUSCITE_VIZ_DIR 缺席 → $DSH_HOME/data/juscite-viz/artifacts
    // （workspace 既有 env>DSH_HOME 目录解析惯例；DSH_HOME 已重定向=零真实接触）。
    const savedVizDir = process.env.JUSCITE_VIZ_DIR;
    delete process.env.JUSCITE_VIZ_DIR;
    try {
      const minimal = await toolRun(VIZ_MODULE, 'render_timeline', { events: [{ date: '2025-01-01', title: '单事件' }] });
      const expectedDir = join(DSH_HOME, 'data', 'juscite-viz', 'artifacts');
      check('T11/缺省目录', 'JUSCITE_VIZ_DIR 缺席 → dir=$DSH_HOME/data/juscite-viz/artifacts（env>DSH_HOME 惯例；临时目录内）且文件可读',
        minimal?.dir === expectedDir && existsSync(minimal.files[0].path),
        `${minimal?.dir}`);
    } finally {
      process.env.JUSCITE_VIZ_DIR = savedVizDir;
    }
  }
}

// ------------------------------------------------------------- G 关系段 ----

const GRAPH_INPUT = {
  title: '当事人关系图',
  entities: [
    { id: 'buyer', label: '买方公司', kind: 'org' },
    { id: 'seller', label: '卖方公司', kind: 'org' },
    { id: 'zhang', label: '张三', kind: 'person' },
    { id: 'li', label: '李四', kind: 'person' },
    { id: 'guarantor', label: '担保公司', kind: 'org' },
    { id: 'equipment', label: '涉案设备', kind: 'property' },
    { id: 'warehouse', label: '中心仓库', kind: 'place' },
    { id: 'dispute', label: '购销合同纠纷', kind: 'event' },
  ],
  relations: [
    { source: 'buyer', target: 'seller', label: '购销合同' },
    { source: 'zhang', target: 'buyer', label: '法定代表人' },
    { source: 'li', target: 'seller', label: '实际控制' },
    { source: 'guarantor', target: 'buyer', label: '履约担保' },
    { source: 'seller', target: 'equipment', label: '保留所有权' },
    { source: 'buyer', target: 'equipment', label: '占有使用' },
    { source: 'equipment', target: 'warehouse', label: '存放于' },
    { source: 'zhang', target: 'li', label: '亲属关系' },
    { source: 'dispute', target: 'buyer', label: '涉' },
    { source: 'dispute', target: 'seller', label: '涉' },
  ],
};
console.log('[p115] G 关系段（render_relation_graph）');
{
  g1 = await toolRun(VIZ_MODULE, 'render_relation_graph', { ...GRAPH_INPUT, formats: ALL_FORMATS });
  g2 = await toolRun(VIZ_MODULE, 'render_relation_graph', { ...GRAPH_INPUT, formats: ALL_FORMATS });
  const svg = bytesOf(g1, 'svg').toString('utf8');
  check('G1/svg节点边', 'svg：实体节点恰 8（rx=10 圆角矩形）+关系连线恰 10（1.6 宽）+标签在画（购销合同/履约担保）',
    (svg.match(/rx="10"/g) ?? []).length === 8
    && (svg.match(/stroke-width="1\.6"/g) ?? []).length === 10
    && svg.includes('购销合同') && svg.includes('履约担保'),
    `n=${(svg.match(/rx="10"/g) ?? []).length} e=${(svg.match(/stroke-width="1\.6"/g) ?? []).length}`);
  check('G2/kind着色', 'kind 闭集着色在画（person 蓝 #3D6FB4；org 绿 #2E9966；property 金 #C08A2D）',
    svg.includes('#3D6FB4') && svg.includes('#2E9966') && svg.includes('#C08A2D'),
    'palette closed set');
  const drawio = bytesOf(g1, 'drawio').toString('utf8');
  check('G3/drawio面', 'drawio：8实体+图题不变、10条原关系不变，另与SVG逐条核对标签引线',
    (drawio.match(/vertex="1"/g) ?? []).length === 9 && (drawio.match(/id="e-r\d+"/g) ?? []).length === 10 && (drawio.match(/edge="1"/g) ?? []).length === 10 + (svg.match(/stroke-width="0\.7"/g) ?? []).length,
    `v=${(drawio.match(/vertex="1"/g) ?? []).length} e=${(drawio.match(/edge="1"/g) ?? []).length}`);
  const vsdx = bytesOf(g1, 'vsdx');
  const page1 = vsdxEntry(vsdx, 'visio/pages/page1.xml');
  check('G4/vsdx形状', 'vsdx：关系图全部SVG元素均有可编辑形状，包含关系文字',
    (page1.match(/<Shape ID=/g) ?? []).length === sceneFromSvg(bytesOf(g1, 'svg').toString('utf8')).length,
    `shapes=${(page1.match(/<Shape ID=/g) ?? []).length}`);
  const mmd = bytesOf(g1, 'mmd').toString('utf8');
  check('G5/mmd回投形', 'mmd=flowchart TD + 实体带 kind 后缀（张三（当事人），N7=id 升序位次）+带标签连线（---|"购销合同"|---）',
    mmd.startsWith('flowchart TD\n') && mmd.includes('N7["张三（当事人）"]') && mmd.includes('---|"购销合同"|---'),
    JSON.stringify(mmd.split('\n').slice(0, 4)));
  check('G6/counts确定性', 'counts={entities:8,relations:10} 恰等；同输入两次五工件逐字节一致',
    g1?.counts?.entities === 8 && g1?.counts?.relations === 10
    && ALL_FORMATS.every((f) => bytesOf(g1, f).equals(bytesOf(g2, f)))
    && JSON.stringify(g1) === JSON.stringify(g2),
    JSON.stringify(g1?.counts));
}

// ------------------------------------------------------------- F 流程段 ----

const FLOW_INPUT = {
  title: '买卖纠纷诉讼流程',
  steps: [
    { id: 'file', title: '起诉立案', kind: 'start' },
    { id: 'accept', title: '受理应诉', note: '7 日内立案' },
    { id: 'trial', title: '举证与开庭' },
    { id: 'verdict', title: '一审判决', kind: 'decision', branches: [
      { label: '上诉', title: '二审审理' },
      { label: '生效', title: '申请强制执行' },
    ] },
    { id: 'execute', title: '执行结案', kind: 'end' },
  ],
};
console.log('[p115] F 流程段（render_flowchart）');
{
  f1 = await toolRun(VIZ_MODULE, 'render_flowchart', { ...FLOW_INPUT, formats: ALL_FORMATS });
  f2 = await toolRun(VIZ_MODULE, 'render_flowchart', { ...FLOW_INPUT, formats: ALL_FORMATS });
  const svg = bytesOf(f1, 'svg').toString('utf8');
  check('F1/svg形状', 'svg：decision 菱形 1 + 箭头多边形 4（恰 5 polygon）+侧支盒恰 2（branchBg #F2F5F8）',
    (svg.match(/<polygon points/g) ?? []).length === 5
    && (svg.match(/fill="#F2F5F8"/g) ?? []).length === 2,
    `p=${(svg.match(/<polygon points/g) ?? []).length} b=${(svg.match(/fill="#F2F5F8"/g) ?? []).length}`);
  const mmd = bytesOf(f1, 'mmd').toString('utf8');
  check('F2/mmd面', 'mmd=flowchart TD + decision 花括号（{"一审判决"}）+分支标签边（-->|"上诉"|）+起点 Stadium（(["起诉立案"])）',
    mmd.startsWith('flowchart TD\n') && mmd.includes('{"一审判决"}') && mmd.includes('-->|"上诉"|') && mmd.includes('S0(["起诉立案"])'),
    JSON.stringify(mmd.split('\n')));
  const drawio = bytesOf(f1, 'drawio').toString('utf8');
  check('F3/drawio面', 'drawio：顶点恰 8（5 步+2 侧支+1 图题）+边恰 6（4 主链+2 分支）',
    (drawio.match(/vertex="1"/g) ?? []).length === 8 && (drawio.match(/edge="1"/g) ?? []).length === 6,
    `v=${(drawio.match(/vertex="1"/g) ?? []).length} e=${(drawio.match(/edge="1"/g) ?? []).length}`);
  const vsdx = bytesOf(f1, 'vsdx');
  const page1 = vsdxEntry(vsdx, 'visio/pages/page1.xml');
  check('F4/vsdx形状', 'vsdx：流程图全部SVG元素均有可编辑形状，包含箭头和文字',
    (page1.match(/<Shape ID=/g) ?? []).length === sceneFromSvg(bytesOf(f1, 'svg').toString('utf8')).length,
    `shapes=${(page1.match(/<Shape ID=/g) ?? []).length}`);
  check('F5/counts确定性', 'counts={steps:5,branches:2} 恰等；同输入两次五工件逐字节一致',
    f1?.counts?.steps === 5 && f1?.counts?.branches === 2
    && ALL_FORMATS.every((f) => bytesOf(f1, f).equals(bytesOf(f2, f)))
    && JSON.stringify(f1) === JSON.stringify(f2),
    JSON.stringify(f1?.counts));
}

// ------------------------------------------------------------- V vsdx 结构段 --

console.log('[p115] V vsdx OPC 结构段');
{
  const vsdx = bytesOf(tl1, 'vsdx');
  const names = vsdxCentralNames(vsdx);
  check('V1/首件+part集', 'OPC：首件=[Content_Types].xml；七件包含document→pages必要关系',
    names[0] === '[Content_Types].xml'
    && JSON.stringify([...names].sort()) === JSON.stringify([
      '[Content_Types].xml', '_rels/.rels', 'visio/document.xml', 'visio/_rels/document.xml.rels',
      'visio/pages/_rels/pages.xml.rels', 'visio/pages/page1.xml', 'visio/pages/pages.xml',
    ].sort()),
    names.join(','));
  const contentTypes = vsdxEntry(vsdx, '[Content_Types].xml');
  check('V2/ContentType', '[Content_Types].xml：三 Override（drawing.main/pages/page）+rels/xml 两 Default',
    contentTypes.includes('application/vnd.ms-visio.drawing.main+xml')
    && contentTypes.includes('application/vnd.ms-visio.pages+xml')
    && contentTypes.includes('application/vnd.ms-visio.page+xml')
    && (contentTypes.match(/<Override /g) ?? []).length === 3
    && (contentTypes.match(/<Default /g) ?? []).length === 2,
    '3 Override + 2 Default');
  const documentXml = vsdxEntry(vsdx, 'visio/document.xml');
  const pagesXml = vsdxEntry(vsdx, 'visio/pages/pages.xml');
  const rootRels = vsdxEntry(vsdx, '_rels/.rels');
  const pagesRels = vsdxEntry(vsdx, 'visio/pages/_rels/pages.xml.rels');
  check('V3/rels链', 'rels 链：root→document→pages→page1，公开2012/main命名空间',
    rootRels.includes('http://schemas.microsoft.com/visio/2010/relationships/document')
    && rootRels.includes('Target="visio/document.xml"')
    && pagesRels.includes('Target="page1.xml"') && pagesRels.includes('relationships/page')
    && vsdxEntry(vsdx, 'visio/_rels/document.xml.rels').includes('Target="pages/pages.xml"')
    && documentXml.includes('http://schemas.microsoft.com/office/visio/2012/main"')
    && documentXml.includes('<FaceName NameU="MiSans"/>')
    && vsdxEntry(vsdx, 'visio/pages/page1.xml').includes('<Cell N="AsianFont" V="MiSans"/>')
    && documentXml.includes('<VisioDocument') && documentXml.includes('<DocumentSettings TopPage="0"/>'),
    'rId1 两级链+根命名空间');
  check('V4/页参数', 'pages.xml：Page ID=0 + PageWidth/PageHeight in 单位在位（画布 px/96 折算向上取整到 0.5in）',
    pagesXml.includes('<Page ID="0"') && /<Cell N="PageWidth" V="\d+(\.\d+)?"\/>/.test(pagesXml) && /<Cell N="PageHeight" V="\d+(\.\d+)?"/.test(pagesXml),
    pagesXml.match(/<Cell N="PageWidth" V="[^"]+"\/>/)?.[0]);
}

// ------------------------------------------------------------- R mermaid 回投段 --

console.log('[p115] R mermaid 回投段');
{
  const shell = readFileSync(SHELL_MERMAID_TSX, 'utf8');
  const tlFirst = bytesOf(tl1, 'mmd').toString('utf8').split('\n')[0].trim();
  const gFirst = bytesOf(g1, 'mmd').toString('utf8').split('\n')[0].trim();
  const fFirst = bytesOf(f1, 'mmd').toString('utf8').split('\n')[0].trim();
  check('R1/指令词在役', '三图 mmd 首词 ∈ {timeline, flowchart}，且两指令词均在壳 MermaidDiagram.tsx 指令词闭集内（MERMAID_SOURCE_REGEX/ DIRECTIVE_WORDS 静态核验=回投在役面）',
    tlFirst === 'timeline' && gFirst === 'flowchart TD' && fFirst === 'flowchart TD'
    && shell.includes('timeline') && shell.includes('flowchart'),
    `tl=${tlFirst} g=${gFirst} f=${fFirst}`);
}

// ------------------------------------------------------------- X 负向段 ----

console.log('[p115] X 负向段');
{
  const badFormat = await toolErr(VIZ_MODULE, 'render_timeline', { events: [{ date: '2024-01-01', title: 'A' }], formats: ['png'] });
  check('X1/格式闭集外', "formats=['png']（闭集外）→ 具名 400「未知导出格式」", String(badFormat.__err).includes('未知导出格式'), badFormat.__err);
  const dupFormat = await toolErr(VIZ_MODULE, 'render_timeline', { events: [{ date: '2024-01-01', title: 'A' }], formats: ['svg', 'svg'] });
  check('X2/格式重复', "formats=['svg','svg']（重复）→ 具名 400「formats 重复」", String(dupFormat.__err).includes('formats 重复'), dupFormat.__err);
  const emptyEvents = await toolErr(VIZ_MODULE, 'render_timeline', { events: [] });
  check('X3/空events', '空时间线→400，时点与期间合计至少1项', emptyEvents.status === 400 && String(emptyEvents.__err).includes('1至100个事项'), emptyEvents.__err);
  const badDate = await toolErr(VIZ_MODULE, 'render_timeline', { events: [{ date: '2024-02-30', title: '假日期' }] });
  check('X4/假日期', 'date=2024-02-30（不存在日历日）→ 具名 400「不是真实日历日」', String(badDate.__err).includes('不是真实日历日'), badDate.__err);
  const overflowEvents = await toolErr(VIZ_MODULE, 'render_timeline', { events: Array.from({ length: 101 }, (_, i) => ({ date: '2024-01-01', title: `e${i}` })) });
  check('X5/事件超限', '101事项→400，时点与期间合计上限100', overflowEvents.status === 400 && String(overflowEvents.__err).includes('1至100个事项'), overflowEvents.__err);
  const unknownRef = await toolErr(VIZ_MODULE, 'render_relation_graph', {
    entities: [{ id: 'a', label: '甲' }],
    relations: [{ source: 'a', target: 'ghost', label: '幽灵引用' }],
  });
  check('X6/未知引用', 'relations.target 引用未知实体 → 具名 400「引用未知实体」', String(unknownRef.__err).includes('引用未知实体'), unknownRef.__err);
  const selfLoop = await toolErr(VIZ_MODULE, 'render_relation_graph', {
    entities: [{ id: 'a', label: '甲' }],
    relations: [{ source: 'a', target: 'a' }],
  });
  check('X7/自环', 'source===target 自环 → 具名 400「自环」', String(selfLoop.__err).includes('自环'), selfLoop.__err);
  const dupEntity = await toolErr(VIZ_MODULE, 'render_relation_graph', {
    entities: [{ id: 'a', label: '甲' }, { id: 'a', label: '甲二' }],
  });
  check('X8/实体重复', '实体 id 重复 → 具名 400「实体 id 重复」', String(dupEntity.__err).includes('实体 id 重复'), dupEntity.__err);
  const overflowEntities = await toolErr(VIZ_MODULE, 'render_relation_graph', {
    entities: Array.from({ length: 61 }, (_, i) => ({ id: `e${i}`, label: `实${i}` })),
  });
  check('X9/实体超限', '61 实体（>60 上限）→ 具名 400「最多 60 个实体」', String(overflowEntities.__err).includes('最多 60 个实体'), overflowEntities.__err);
  const badKind = await toolErr(VIZ_MODULE, 'render_flowchart', { steps: [{ id: 's', title: '一步', kind: 'quantum' }] });
  check('X10/kind闭集外', "kind='quantum'（闭集外）→ 具名 400「须为 start|process|decision|end」", String(badKind.__err).includes('start|process|decision|end'), badKind.__err);
  const overflowBranches = await toolErr(VIZ_MODULE, 'render_flowchart', {
    steps: [{ id: 's', title: '判断', kind: 'decision', branches: Array.from({ length: 5 }, (_, i) => ({ label: `b${i}`, title: `支${i}` })) }],
  });
  check('X11/分支超限', '5 分支（>4 上限）→ 具名 400「分支最多 4 条」', String(overflowBranches.__err).includes('分支最多 4 条'), overflowBranches.__err);
  const emptySteps = await toolErr(VIZ_MODULE, 'render_flowchart', { steps: [] });
  check('X12/空steps', '空 steps → 具名 400「非空数组」', String(emptySteps.__err).includes('非空数组'), emptySteps.__err);
  const dupStep = await toolErr(VIZ_MODULE, 'render_flowchart', { steps: [{ id: 's', title: '一' }, { id: 's', title: '二' }] });
  check('X13/步骤重复', '步骤 id 重复 → 具名 400「步骤 id 重复」', String(dupStep.__err).includes('步骤 id 重复'), dupStep.__err);
}

// ------------------------------------------------------------- D2 退役段 ----

console.log('[p115] D2 退役段');
{
  const order = await host.disposeAllAsync();
  check('D2/工具摘除', '退役后 ToolDecl 摘除（viz toolsOf 空；staged 清理）',
    host.moduleHost().toolsOf(VIZ_MODULE).length === 0,
    `order=${JSON.stringify(order)} toolsOf empty`);
}

process.exit(finish('probe-115-viz-export'));
