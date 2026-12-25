---
name: legal-document-formatting
description: Juscite 的 Word/DOCX、PDF 与 Excel/XLSX 确定性执行技能。PPT/PPTX 统一由 open-kimi-ppt Skill 负责；本技能不得新建演示文稿。Office MCP 仅在受信任执行器确认本地方法遇到结构性能力边界后最后兜底。Word 中文正文默认宋体、小四 12pt。
license: MIT
来源: 本产品自写技能（业主自有）
---

# Juscite 文档格式 Skill

## 核心规则

- Word、PDF、Excel 默认使用 `document_skill_execute`，不要用 bash 手工调用 Python，更不要直接使用 OfficeMCP。任何 PPT/PPTX 任务统一交给 `open-kimi-ppt`。
- 一个确定性任务尽量一次 worker 完成；worker 只返回紧凑 JSON，不渲染整篇 HTML/XML。
- OfficeMCP 默认不可见。只有 `document_skill_execute` 返回 `fallback_available:true` 后，`request_office_fallback` 才会临时出现；模型自己创建文件不能解锁。
- 环境、依赖、参数和普通脚本错误均不得触发 OfficeMCP。
- 修改已有文档默认另存副本。

## 内置 Office Python 环境

正式安装版 Juscite 随应用携带 Office Python runtime，预装 `python-docx`、`openpyxl`、`python-pptx`、`lxml`、`Pillow`。`document_skill_execute` 会从 `resources/office-runtime` 自动发现并使用它。

**正式安装态禁止现场创建 venv、禁止 pip install、禁止要求用户配置 Python。** 如果内置 runtime 缺失或损坏，直接报告安装损坏，不得改用 OfficeMCP 掩盖环境问题。开发态才允许本地 Python/managed venv 作为调试兜底。

## 格式优先级

用户明确要求 > 用户提供的参考 DOCX/模板 > 对应法律文档 profile > `legal-default`。

没有更高优先级规则时，Word 中文正文固定默认：**宋体、小四 12pt**；英文和数字默认 Times New Roman 12pt。普通报告 A4，上下 2.54cm、左右 3.17cm，1.5 倍行距，首行 2 字符，段前后 0。

## `document_skill_execute`

- `kind`: `docx` / `pdf` / `xlsx` / `reference` / `profile` / `legacy`；`pptx` 仅保留已有文件的兼容检查/替换，不得用于新建。
- `operation`: 对应 worker 操作
- `args`: 传给该操作的字符串参数数组

普通任务成功后立即交付，不追加“再看一下”的 view/HTML 循环。

### 新建 Word：正文直接随工具调用传入

新建普通 Word 时不要探测 `help/list`，也不要用 bash 或 Python 先写中间文件。一次调用传入完整 Markdown：

```json
{
  "kind": "docx",
  "operation": "from-markdown",
  "content": "# 文献综述\n\n正文……",
  "outputPath": "文献综述.docx",
  "profile": "academic"
}
```

`outputPath` 的相对路径以当前线程工作区为基准。可选 profile 为 `legal-default`、`academic`、`litigation`、`legal-opinion`、`court-filing`、`research-report`。只有修改既有文件或高级操作才使用 `args`。

### 多级编号与签名分页（合同/协议类文稿）

起草合同、协议等需要多级编号的文稿时，`from-markdown` 传 `"numbering": "contract"`（或 args `--numbering contract`）开启显式编号模式；开启后：

- **模型不再手写编号前缀**——标题文本只写标题本身（如 `## 标的与价款`），不写 `## 1. 标的与价款`；首 `#` 题名与序言不编号，合同层级从 `##` 起由程序计数（`1.`、`1.1`、`1.1.1`、`1.1.1.1`，下级自动清零）。带前缀、空标题或跳级输入会被具名拒绝并要求修正，不会产出 `0.`、`0.1` 或 NaN。
- **签名页独立**：签名栏前在 Markdown 里显式给一行 `<!-- pagebreak -->` 块标记，worker 写真实 Word 分页（`w:br type="page"`）；不靠模糊中文标题猜语义。
- 文字编号只是生成时序号：Word 打开后新增中间标题不会自动重排；需要随插入重排时，使用者可在 OnlyOffice/Word 的原生编号工具里明确转换，worker 不假称文字编号已是 Word 动态编号。
- 表格行列不齐时：短行自动补空、超长行保留全部数据并在结果 `table_reports` 里具名报告多出列/表头缺失，不静默截断实质内容。

## 法律文档语义 profile

使用 `kind:"profile", operation:"apply"`。

### `fact-memo`
案件事实、大事记、待核实问题：正文宋体小四；大板块 Heading 1；事实分组/问题主题 Heading 2；具体“时间+事实+材料来源”仍是正文，不滥用大纲级别。

### `legal-research`
法律问题调研：正文宋体小四；**调研问题=Heading 3，法条标题/案例标题=Heading 4，法条内容和法院说理=Normal**；内容优先按“结论→法条→案例”。失效但重要法条要文字标注，关键内容可下划线。

需要精确指定层级时写很小的 `structure.json`，例如：

```json
{"styles":[
  {"exact_text":"公司清算注销后，账簿由谁来管理？","style":"Heading 3"},
  {"exact_text":"《会计档案管理办法》（2015）","style":"Heading 4"}
]}
```

然后在 `profile apply` args 中增加 `--structure-spec`,`structure.json`。

### `engagement-agreement`
委托代理协议/服务协议：正文仍宋体小四；默认 1.25 倍行距、不强制首行缩进；保留“第1条 / 2.1 / （1）”编号结构，不机械转成 Heading；保留页码、签章页和既有字段。

### `case-notes`
办案手记/工作底稿：正文默认宋体小四；Heading 1/2 表示事实与议题层级；允许“事实时间线+观点表+法条+案例+工作问题”混排；默认不洗平表格和局部结构。

### `case-tables`
案件基本信息表、联系人表、进展表、证据目录：保留表格结构和列宽；单元格默认宋体小四，表头加粗；不套正文首行缩进。

## 参考 DOCX

`kind:"reference", operation:"inspect"` 提取样板格式摘要；`operation:"apply"` 一次把样板页面、正文和 Title/Heading 1-4 样式应用到目标 DOCX。

reference worker 会解析 Word 样式继承；不复制样板正文、案名、姓名、页眉页脚文字、批注或修订内容。

## Excel / XLSX

`kind:"xlsx"` 支持：

- `inspect`：只返回工作表数量、行列规模、合并单元格、冻结窗格和可选的小范围 preview，不把整本工作簿数据塞进上下文；
- `from-json`：从结构化 JSON 一次生成 XLSX；
- `replace`：在现有 `.xlsx/.xlsm` 中安全批量替换文本；
- `mother-table`：大事记母表导出——`args:["--input","casefile.json","--output","母表.xlsx"]`，经 `viz-chronicle-master` 的 `to_render.py` → `build_xlsx.py` → `cache_formulas.py` 直写 OOXML 公式缓存值（不调用 LibreOffice）；失败或取消按 worker 状态返回且不产出成品。

XLSX 处理三条关键要求：

- **模板格式优先**：有母版/模板时保留其样式、列宽、字体与既有内容，只在对应单元格填值或做局部替换；不要另建新簿重建样式，也不覆盖原件（另存副本）。
- **动态公式有价值但不强求全公式化**：保留 Excel 公式、可见假设与来源，新增/调整的统计列优先用可追溯公式；原始交易事实仍以原文/整数分为准，不能被公式或缓存值覆盖；历史底稿不强制把每笔金额都改成公式。
- **读写红线**：不要用 `data_only=True` 打开后直接 `save()`——重存会永久丢失全部公式，只剩缓存值或空；读缓存用只读副本，保存公式必须保持 `data_only=False`。Windows 环境不要照搬 Linux 宏目录式重算（例如把宏装进用户全局目录），绝不修改用户全局 Standard 宏；任何重算子进程必须带 timeout，超时即停并返回具名失败，不把超时、无缓存或 `None` 当成功或 0。

案件基本信息表、联系人表、案件进展表、证据目录等优先直接产出 XLSX，而不是让模型逐单元格操作 Office 工具。

## PDF

同一报告已生成 DOCX 后，直接从 Word 转换，禁止再搜索 PDF 工具或重新生成一遍正文：

```json
{
  "kind": "pdf",
  "operation": "from-docx",
  "args": ["--input", "研究报告.docx", "--output", "研究报告.pdf"]
}
```

PDF 导出有两条互不替代的真实路径，Skill 指令必须与实际 converter 一致：

- **原件保真 PDF（含页眉/脚注/表格/图表/中文 NotoSansSC/既有修订）**：走应用编辑器的 OnlyOffice/x2t 原链（`document:save` targetExt:'PDF'，文书页「导出 PDF」动作）。这条路径不经本 Skill 的 ReportLab worker；不能用 ReportLab 重排冒充原件保真导出。
- **正文重排 PDF**：`pdf/from-docx` 用 Juscite 随应用打包的 ReportLab 排版器，只服务明确的新文稿排版任务（按 DOCX 正文 12pt、1.5 倍行距、页边距、标题层级、列表编号和表格顺序重建），不探测、不调用 LibreOffice、Microsoft Office、WPS、Acrobat、Preview，也不读取用户系统字体。返回结果必须同时满足 `converter:"juscite-reportlab-bundled"`、`verification.songti_embedded:true`、`verification.font_program_embedded:true`、`verification.external_office_used:false`；否则不得交付。

需要 PDF/A-2b 或 tagged PDF（归档/无障碍标签）时用 `pdf/native-export` 真分支——它使用本机已安装的 LibreOffice/soffice，是唯一允许接触本机 LibreOffice 的 PDF 路径：

```json
{
  "kind": "pdf",
  "operation": "native-export",
  "args": ["--input", "研究报告.docx", "--output", "研究报告.pdf", "--pdfa", "--tagged"]
}
```

`--pdfa` 产出 PDF/A-2b，`--tagged` 产出标签化 PDF（可同时勾选）。本机未装 LibreOffice 或转换失败时返回具名 `unsupported`，不得静默退回普通 PDF 或 ReportLab 重排冒充归档导出；worker 不做未经组件验证的归档合规宣称，只回报 status/path/engine 与实际产物。

## 旧 `.doc` / `.xls` / `.ppt`

先走本地转换，不能因为扩展名旧就直接启用 MCP：

```text
document_skill_execute({kind:"legacy",operation:"convert",args:["--input","OLD.xls","--output","NEW.xlsx"]})
```

worker 会优先使用可用的 LibreOffice/soffice headless 转为 `.docx/.xlsx/.pptx`，成功后继续正常 Skill 流程。只有转换器不存在或全部本地转换尝试失败，才可能返回 `fallback_available:true`。

## 通用 DOCX

`kind:"docx"` 支持 `inspect`、`normalize`、`page`、`from-markdown`、`replace`、`template-fill`、`legal-opinion`、`court-filing`、`format-audit`、`format-normalize`、`word-to-markdown`。

### 模板填充（`template-fill`）

```json
{ "kind": "docx", "operation": "template-fill", "args": ["--engine", "docxtpl", "--input", "模板.docx", "--values", "数据.json", "--output", "成品.docx"] }
```

复杂/新原 DOCX 模板（含循环、条件、表行循环）统一传 `--engine docxtpl`（纯 Jinja 语法）；legacy 方括号/optional 模板不传 `--engine`（缺省 auto 按模板内 `{{ }}` 自动判定，老调用行为不变）。两套语法显式区分，不做字符串替换冒充等价。docxtpl 的 `--values` JSON 保留 list/dict/bool 原类型；实际必需的缺变量由 StrictUndefined 具名失败（不产半个文件），`potential_missing` 仅提示可补件，不拦合法 `{% if %}`/`default` 分支；渲染成功才写输出（源模板不写回）。结构标签写法：

```text
{{ 委托人 }}                                   ← 标量占位（保字符样式）
{% for 条款 in 条款列表 %}…{% endfor %}        ← 段落循环（值是 JSON 数组）
{% if 争议解决 %}…{% endif %}                  ← 条件段（值是 JSON 布尔/对象）
表格行循环：表头行下第一列单元格写
  {% for 行 in 明细 %} | {{ 行.项目 }} | {{ 行.金额 }} |
  {% endfor %}
```

用户动作仍是选模板、给数据、预览、生成；未填字段按模板原样保留，不得宣称「已全部填充」。

### 法律意见书（`legal-opinion`）
```json
{ "kind": "docx", "operation": "legal-opinion", "args": ["--input", "意见书素材.json", "--output", "法律意见书.docx"] }
```

素材 JSON 固定九节（一、声明与依据 … 九、保留事项）按序出稿；缺节具名报告；中文标点归一只作用模型叙述，引用 URL/案号/小数/英文合同标识保持原字面；事实/分析条目全量保留不截断。返回的 `quality` 是结构/格式质量分（节序/标点/签发栏检查），**不得向用户显示为「法律结论已核验」**——事实、法源与法律正确性仍需律师核验。

### 法院排版（`court-filing`）

```json
{ "kind": "docx", "operation": "court-filing",
  "args": ["--input", "文书.md", "--output", "文书.docx",
           "--law-firm", "律师事务所名", "--case-name", "案名", "--case-no", "案号"] }
```

仅用户明确选择该版式时使用（仅明示叠加，不宣称所有法院统一强制格式）。页眉只由可信署名数据组装；页脚「第 PAGE 页 / 共 NUMPAGES 页」为真实域，打开时刷新；只导出新文稿/派生稿，绝不重排覆盖原件 DOCX。方正小标宋简体/仿宋_GB2312 未安装时由查看器以替代字体显示，如实说明替代，不假称小标宋可用。

### 类案检索报告 DOCX（`research-report` profile）

仅用户明确要求 DOCX 时用 `from-markdown` + `"profile": "research-report"`（版式 reference 见 legal_research 技能 `references/research-tools/`）；未请求 DOCX 不主动制造产物。原文摘引用 `>` 段（楷体缩进样式）、缺口栏目保留并写明缺口、案例编号与分析一致、链接保持可点。

### 格式检查与归一副本（`format-audit` / `format-normalize`）

```json
{ "kind": "docx", "operation": "format-audit", "args": ["--input", "文书.docx", "--format-profile", "contract"] }
{ "kind": "docx", "operation": "format-normalize", "args": ["--input", "文书.docx", "--output", "文书-归一副本.docx", "--format-profile", "contract", "--scopes", "page,styles,body", "--cleanup", "fakeIndent,trailingSpace"] }
```

`--format-profile` 为六档规范档：`litigation`/`report`/`contract`/`evidence`/`academic`/`govdoc`。归一副本按文种各出一份、**原件不覆盖**（`--output` 不得等于 `--input`）；返回具体改变字段清单。只选 `--scopes page` 时不动正文与表格。`--cleanup` 只允许清单内清理项；未选 cleanup 而可见文本改变会被拒绝输出（不产半个文件）。零改动断言只证明文本检查范围内零变更，域更新/分页不在断言范围。

### Word→Markdown（`word-to-markdown`）

```json
{ "kind": "docx", "operation": "word-to-markdown", "args": ["--input", "原件.docx", "--output", "读面.md"] }
```

**Word→MD 是学习的派生读面，与原件更新分别进行**：只作检索/模板学习文本，原表格/脚注/字段含义不借 MD 反写原件；MD 产物不覆盖 DOCX；结果带来源 DOCX 路径与 pandoc 版本。缺 Pandoc/转换非零退出/超时具名 `dependency_unavailable` 失败，不回空字段、不产假成功文件。

已有 PPTX 的兼容检查/简单替换可以暂时使用 `kind:"pptx"` 的 `inspect`、`replace`；任何新建、重构风格或实质编辑都必须进入 `open-kimi-ppt`，生成可编辑 PPTD 项目并通过统一 runner 导出。

普通格式修改目标 1-3 次工具调用；新建普通 Word/Excel 目标 2-4 次。文件越大，主要增加本地 Python CPU 时间，不应线性增加模型轮数。

## OfficeMCP 最后兜底

只有受信任执行器确认本地路径已遇到真实能力边界时才会返回 `fallback_available:true`，例如复杂 Track Changes/修订、宏、无法安全保持格式的跨-run替换，或 `.doc/.xls/.ppt` 本地转换确已失败。

此时才调用 `request_office_fallback`。解锁后只补剩余小部分：禁止 `view html`，禁止反复 help，同类操作 batch，必要 validate 通过后立即结束。

## PPTX 方法

> P09-W05（A0945）：以下方法参照 cn-legal 的 pptx 指南要点改写为本机流程（该指南专有许可，未复制其原文）；当前由现 Office worker、open-kimi-ppt 与 OnlyOffice 承担读写与创建，不另装 markitdown/pptxgenjs 工具链。

### 何时走哪条路

- **新建演示文稿**：统一走 `open-kimi-ppt` 技能（PPT 设计/讲稿/导出 PPTX 与 PDF），不在 `document_skill_execute` 中新建 PPTX；受众、时长、核心主张、页数等问题写入该技能的方法配置。
- **已有 PPTX 读取/简单替换**：`document_skill_execute` 的 `kind:"pptx"`、`operation:"inspect"` / `"replace"`；不改写母版/图表等复杂对象。
- **应用内打开与编辑**：文书页 OnlyOffice slide 编辑器（同一 docs 二进制 CAS；保存前校验容器类型与 revision，不假称 Word native revision 同等能力）。
- **图示素材**：法律图示优先用 viz 本地导图（SVG/PPTX）再插入或引用，不重复造第二套 PPTX 引擎。

### 读取、页序与缩略图

- 页序与缩略图按 `ppt/presentation.xml` 的 `sldIdLst` 和 `ppt/_rels/presentation.xml.rels` 的**关系顺序**输出，**不要按 slide1/slide10 文件名排序**（两位数页码排序会把第 10 页排到第 2 页前）。
- 隐藏页（`show="0"`）在缩略图/清单里单独标明；演讲者备注按对应 slide 的 notesSlide 关联读取，不把备注当正文。
- 模板版式、母版、图表与备注保持原对象，不重建；需要检查时逐页看真实渲染（文字遮挡、截断、越界、占位残留），不要只看生成返回值。

### 修改与检查边界

- 局部修改只改受影响页及其对应备注/讲稿，保持同版本保存并报告改动；不改无关页。
- 没有发现问题时不人为改一处来「刷检查」；原文/引用保留来源，文字与渲染分别验证（视觉检查不等同于内容/引文正确）。
- 不把「每页必须有图/粗体标题/至少修一次」当作硬门禁。
