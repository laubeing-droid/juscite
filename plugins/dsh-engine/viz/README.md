# @juscite/dsh-viz

本机案件可视化插件。正常应用抽屉「案件作业 → 案件可视化」提供结构化输入、实际图件预览、缩放、保存重开、取消和下载。界面沿用产品字体与色调；材料、原文、输入和图件保存在本机，不请求模型或外网。

## 时间线与期间图

- 有期间时使用日期比例条形图；精确日期齐全时使用日期比例轴；日期不完整时自动改为编号图，不补造日期。
- 时点与期间合计1至100项；期间明示含末日或不含末日，仅计算输入日期的算术长度，不判定法律期间。
- 支持1至2个经用户确认身份的语义泳道；同一泳道内的几何横带自动错开。编号卡片、期间说明与时点卡片保持独立完整位置。
- `protocol: capacity-v1` 使用 `action: plan` 先计算骨架与逐项容量，不生成文件；之后填入原文摘录，以 `action: render` 交付。每项标题最多26字、附注最多56字，几何保持一致；允许少写，不凑字数或增加事实。
- 来源为 `{sid,document,locator,quote,medium}`，事项通过 `src_sids` 引用。标题与附注必须是所指原文按顺序组成的子序列；换词、调序和添字拒绝。交付主轴只收声明为 `occurred` 的事项，该声明仍须人工核对。
- 来源索引导出五列：图上编号、卡片文字、出自材料、定位、原文摘录。`medium: image` 明示读图转写和逐字核对提示，不声称完成 OCR 或事实认证。

旧调用不传容量协议时保留真实日期必填、标题60字、附注200字及缺省五格式合同。旧同日排序仍按标题、原序；容量协议保留同日输入顺序。

## 三个原工具与导出

`render_timeline`、`render_relation_graph`、`render_flowchart` 均沿已有 EXACT-NAME 和审批链，不新增模型工具名。关系图保留实体类型、关系文字和确定性圆环；流程图保留按数组顺序的主链及每步最多4条命名终点侧支。

导出闭集为 `svg/html/drawio/vsdx/mmd/pptx/trace`。工具缺省仍为前五种，正常时间线页面请求全部七种；另外两图型请求六种（无虚构来源表）。SVG、HTML、Mermaid 与既有消息渲染面兼容。时间线的 draw.io 保留全部母版文字、轴线和图形；Visio 与 PPTX 逐元素读取同一 SVG 母版，包含文字、线、圆、矩形及多边形。

PPTX 使用已有随包 Office Python 与 python-pptx 1.0.2，无新下载依赖。密集纵向图按完整事项行分页，重复页头，保持字号和坐标比例，跨页连线裁切；不把长图整体缩成小字。Visio 使用公开2012/main命名空间，96px=1英寸、Y轴翻转、中心定位，并保留完整 OPC 关系和 MiSans 字体声明。

内容寻址路径为 `<type>-<hash8>.<ext>`，相同输入导出与返回 JSON 逐字节相同，ZIP 元数据固定。目录为 `JUSCITE_VIZ_DIR`，否则 `$DSH_HOME/data/juscite-viz/artifacts`。同名 `.input.json` 保存可编辑输入和结果，无第二数据库。已启用插件的真实目录通过原备份 owner 收入恢复范围。

## P 接口

| 路径前缀 `/api/juscite-viz` | 方法 | 用途 |
|---|---|---|
| `/render` | POST | 图型与结构化输入，包含容量计划 |
| `/cancel` | POST | 取消请求并等待自有导出进程退出 |
| `/artifacts` | GET/HEAD | 已保存图件 |
| `/artifact` | GET/HEAD | 有限文件名读取；二进制以 base64 信封穿过原生文字传输 |
| `/backup-scope` | GET/HEAD | 提供实际 owner 目录 |

原 runtime 分派行不新增业务路由。子进程不继承供应商密钥；生产缺少随包 Office 环境时具名报错，保留已有矢量工件。

## 验证与范围

`probe-128-viz-expansion.mjs`：真实 DSH 挂载、两趟几何、日期与期间比例、泳道、密集避让、来源拒绝、七格式、实际随包 Python 回读、密集分页、确定性、恢复输入、路径边界和取消。

`probe-128-viz-ui.mjs`：真实浏览器正常抽屉入口、结构表单、实际 P 后端和随包导出、下载回读、重开、缩放和窄屏。原生传输在该 UI 探针中是声明的夹具，不能替代安装候选验收。

`probe-115-viz-export.mjs` 保留旧三图型五格式兼容回归，按母版全部元素核对可编辑导出；Visio 格式链依据 [Microsoft 官方 XML 说明](https://learn.microsoft.com/en-us/office/client-developer/visio/facename-element-facenames_type-complextypevisio-xml)。

真实 Visio、LibreOffice、PowerPoint 桌面打开及最终安装候选：`NOT_RUN`。来源忠实检查不能认证输入事实的真实性、完整性或法律效力。关系圆环长标签的碰撞避让、任意 DAG/回环流程图仍是旧范围中的明确残项，不能把当前主链与侧支称为任意图布局。
