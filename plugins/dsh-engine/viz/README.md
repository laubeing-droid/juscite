# @juscite/dsh-viz（#115 viz 渲染插件 · 建包首提）

「时间线/关系图/流程图导出」功能点的模型工具面（#108 可视化面施工落点；插件整合矩阵 v3 viz 行，同 calc #113 / butler #114 建包形态）。**本体=确定性布局+写出核**：零时间戳、零随机数、同输入两次调用产出逐字节相同的工件与返回 JSON。

## 工具面（3，ctx.tools.register → EXACT-NAME → tool-allowlist → 审批门既有链；缺省 policy=on-request）

| 工具 | 图型 | 入参核 | 布局核 |
|---|---|---|---|
| `render_timeline` | 时间线 | events 1..100（date=真实日历日 YYYY-MM-DD；title ≤60；note ≤200） | 事件按（日期,标题,原序）升序，中轴左右交替 |
| `render_relation_graph` | 关系图 | entities 1..60（id 唯一 ≤40；label ≤40；kind 闭集 person/org/property/event/place/other）；relations 0..200（须引在册实体；自环拒绝） | 实体按 id 排序圆环均匀角距（自顶顺时针），关系=带标签连线 |
| `render_flowchart` | 流程图 | steps 1..60（id 唯一；kind 闭集 start/process/decision/end，缺省 process；branches ≤4 条/步） | 数组序纵向主链（形状随 kind），decision 带命名侧支盒（右侧车道） |

导出格式闭集 `formats`：`svg` / `html` / `drawio` / `vsdx` / `mmd`（缺省全出；重复/闭集外具名 400）。

## 渲染引擎对照结论（票面落点列 1「生态有现成件=装/用不自养」对账）

| 件 | 对照结论 |
|---|---|
| mermaid（生态件，**已在用**） | 壳内消息内嵌渲染面在役（`shell-source/src/renderer/src/components/chat/MermaidDiagram.tsx`，@streamdown/mermaid）。mermaid 需浏览器 DOM；Node 无头渲染的生态现成件只有 @mermaid-js/mermaid-cli（puppeteer+Chromium 下载）——重依赖+装机拉网+打包 ABI 纠缠，不引入。**用其语言面**：三图型均出 `.mmd`（timeline / flowchart TD 两指令词，均在壳指令词闭集内），同一图可回投壳内在役面渲染（probe-115 有回投核验）。 |
| drawio | 盘查件导出形态=公开 mxGraphModel XML；包内确定性写出，与 SVG **共用同一布局几何**（坐标 1:1）；时间线=每事件一文本节点（装饰轴/连接线不移植，具名口径）。 |
| vsdx | Visio OPC 最小件（stored ZIP 固定时间戳=字节确定性；[Content_Types].xml 首件）。**真 Visio/LibreOffice 打开验证=具名残项**（探针验 OPC 结构+part 清单+XML well-formed+形状计数）。 |
| SVG/HTML | 包内确定性布局+序列化；文本测宽=估宽（无字体测量引擎：CJK≈1.0×fontSize、其余≈0.62×fontSize，只影响盒子尺寸不影响语义，具名口径）；HTML=自包含内嵌 SVG+mermaid 源码块，零 CDN 零网络（M21 离线纪律）。 |

无头三图型全格式渲染引擎的生态现成件（mermaid-cli 等）不满足装机/离线/ABI 约束 → 对照列②的第二支：**包内确定性封装**；mermaid 生态价值以 DSL 语言面+壳内在役渲染面回收。

## 工件落盘

`JUSCITE_VIZ_DIR` env > `$DSH_HOME/data/juscite-viz/artifacts`（池内 workspace 既有 env>DSH_HOME 目录解析惯例，无新机制）。文件名=内容寻址：`<type>-<sha256(canonical input) 前 8 hex>.<ext>`——同图复渲染=同路径同字节（幂等覆盖）。

票面「输出落工件目录经 ctx hub」对账：工具面本身经 ctx.tools.register（hub 唯一入口，铁律③ EXACT-NAME 既有链）；落盘不走 G5 storageDomain（JSON KvTable，不承载二进制 vsdx）也不走 G8 workingDirectory（生产态=serve-entry 进程 cwd，非工件目录语义）——两者具名，选池内既有目录惯例。

## 诚实边界（具名残项/口径）

- **vsdx**：最小 OPC 件（无 masters/stylesheet/connects 粘贴面）；探针只验结构与计数；真 Visio/LibreOffice 打开验证待业主环境验收。
- **无任意 DAG 布局**：流程图侧支=命名终点盒，不回接主链；富布局（泳道/回环/并行）=#108 渲染做法底稿具名残项。
- **圆环无碰撞避让**：长标签实体多时可能重叠（估宽已知口径）。
- **壳内预览/浏览面**：工件以文件路径回带，壳侧打开/预览 UI=壳侧残项（本包零壳改动）。
- **#108 底稿依赖**：渲染做法四类底稿未就绪（同 #113 对 #104 的姿势），本包先行落地确定性首提三图型；底稿就绪后按功能点扩容进包，不另开新面。

## 探针

`probes/probe-115-viz-export.mjs`：挂载段（12 包/3 工具 EXACT-NAME 出线/策略面/零 HTTP 面）+ 三图型合成数据渲染导出段（五格式结构断言+确定性 ×2+mermaid 回投核验）+ 负向段（空输入/假日期/未知引用/自环/闭集外 kind 与 format/超限）+ 退役段。
