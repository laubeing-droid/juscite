# SOURCE — legal_document_formatting 资产目录来源登记

## scripts/legacy_office_worker.py（P01-W11 改动段，2026-12-09）

- 来源仓库：`juscite-doc-heuristics-261205-v0.3.24`（本地取证副本：
  `<local>/1.法律工作区/竞品情报工作区/产品/juscite线/1-关注/doc-heuristics/juscite-doc-heuristics-261205-v0.3.24`，只读）。
- 许可：**无许可文件（未授予复制权，NONE）**——原仓库根与被复制目录均无
  LICENSE/NOTICE/AUTHOR 原件可迁（2026-12-09 实查：仓库根仅 00-交付说明.md、
  00-施工记录.md、FINDINGS-侦察报告.md、INVENTORY-哈希清单.tsv、
  pristine-tree-snapshot、source），故本目录不设 LICENSE.txt（无许可文本可
  复制），**不标任何宽许可**；对外发布前的授权掌握归业主（施工单第二节
  「来源许可与声明义务」：NONE＝照搬须自有授权或另获授权）。
- 原文件：`source/out/main/index.js`（doc-heuristics主进程 bundle）——LibreOffice 候选
  枚举与 `--version` 探测段 :25122-25345（collectFromRegistry / collectFromEnv /
  collectFromPath / collectFromDriveScan / collectFromMacAppDirs /
  classifyVersionOutput / detectLibreOfficeWith；A0597 来源逐件锚 = :25360
  detectLibreOffice）。
- 取材方式：复制后适配（施工单第二节；本包取复制原件的来源只有这一家，原件
  照搬，施工完成后由主审逐文件 review 并优化）。
- 改了什么：`candidates()` 就地并入doc-heuristics枚举算法（注册表 App Paths /
  LibreOffice UNO InstallPath /64 /32 + ProgramFiles 环境目录 + PATH
  where/which + C..Z 盘 LibreOffice* 安装目录扫描 + darwin app-dir + linux
  固定路径）并逐候选真实执行 `--version` 记录版本串与耗时；探超时（10 秒）
  与探测未成功一律 `available_unverified`，**不凭路径含 LibreOffice 称兼容**
  （记录卡 A0597 纠偏，覆盖doc-heuristics pathLooksLikeLibreOffice 兜底分支，该分支不
  搬）；`--version` 自称 OpenOffice 的具名 `incompatible`。返回 str 子类
  （路径本体继续可当 argv 用），`emit`/`cmd_convert` 既有 convert 流程零改动；
  `main` 追加只读 `candidates` 子命令（docs 插件 libreoffice 状态路由透传用，
  convert 子命令原样）。
- 本目录其余文件（skill.json / SKILL.md / requirements.txt / scripts/ 其余
  worker 与 references / agents / tests）：P01-W11 零触碰。

插件侧同包登记见 `plugins/dsh-engine/PROVENANCE.md`「docs 包 P01-W11」节。

## scripts/pdf_worker.py（P01-W12 改动段，2026-12-09）

- 本文件为 Juscite 自有 worker（MIT 正本树，无外部复制面）；P01-W12 追加
  `native-export` 子命令（--input DOCX --output PDF [--pdfa] [--tagged]）：
  直接复用同目录 `legacy_office_worker.py` 的 `candidates()`（P01-W11 并入的
  doc-heuristics枚举算法）定位本机 LibreOffice，执行
  `soffice --headless -env:UserInstallation=<隔离profile> --convert-to
  pdf:writer_pdf_Export:{...}`；`--pdfa`→SelectPdfVersion=2（PDF/A-2b）、
  `--tagged`→UseTaggedPDF；staged 原子替换输出到受控路径，绝不覆盖输入 DOCX；
  结构化返回 status/path/engine；PDF/A 不做未经组件验证的归档宣称；LO 缺失/
  失败给可操作 unsupported，不静默退普通 PDF 冒归档导出。from-docx bundled
  渲染路径零改动。
- 改动依据：P01-W12 施工单第三节（K0120 并入差异）；worker 脚本本体无外部
  来源复制，候选探测的来源登记见上方 legacy_office_worker.py 节。

插件侧同包登记见 `plugins/dsh-engine/PROVENANCE.md`「docs 包 P01-W12」节。

## scripts/docx_worker.py、scripts/skill_runner.py、SKILL.md（P02-W06 改动段，2026-12-09）

- docx_worker.py 为 Juscite 自有 worker（MIT 正本树）；本包按施工单第三节五步
  扩展（全部挂现 build_parser，复用 PROFILES/apply_profile，不新增第二引擎）：
  1. **A0059 编号模式/显式分页**：移植 review-anchor `backend/src/lib/chatTools.ts`
     :108-113 编号纪律原句（AGPL-3.0 来源，只取确定性算法与提示纪律、非逐字
     复制）——`--numbering contract` 显式编号模式：首 H1 题名不编号、H2 起程序
     4 层计数/子层清零（1、1.1、1.1.1、1.1.1.1），模型不带文字编号前缀（带前
     缀/跳级/越界/空标题具名拒绝，不产 0 或 NaN）；`<!-- pagebreak -->` 块写真
     实 `w:br type="page"`；表格短行补空、超长行保全部数据并在
     `table_reports` 具名报告。中文序号/现模板格式保原配置，不改 Times New Roman。
  2. **A0060 legal-opinion profile 与子命令**：legal-reasoning
     `backend/app/services/legal_opinion.py`（无许可文件 NONE，本地取证副本只读）
     的 REQUIRED_SECTIONS/build_formal_legal_opinion/inspect_legal_opinion 复制
     适配：九节顺序出稿、缺节具名、`inspect` 改按出现位置校验节序（修原仅标题
     子串缺陷）、条目**全量保留不截断**（修原 `[:10]` 静默丢项）、
     `normalize_opinion_narrative` 引用 URL/案号/小数/英文标识/引号段先摘出保护
     （修原 normalise 破坏字面引用缺陷）；quality 附「不代表法律结论已核验」注明。
  3. **A0421 case-ref-filing profile 与子命令**：case-ref
     `src-tauri/src/docx_filing.rs`（PolyForm-Noncommercial-1.0.0，只取排版数据
     与页眉页脚规则，不搬 Rust 二进制）——Role 尺寸（小标宋 16pt/黑体
     15/14pt/仿宋_GB2312 14pt）、A4 四边 2.54cm、header/footer 1.25cm、1.5 倍
     行距、首行缩进 2 字；HeaderInputs.lines 语义组页眉（律所 + 案名·案号），
     页脚「第 PAGE 页 / 共 NUMPAGES 页」真实域（OxmlElement fldChar）+
     settings `updateFields`；filing 叠加语义：无序列表去圆点、`---` 丢弃、
     有序列表编号写进文本；只导出新文稿，绝不重排覆盖原件 DOCX；字体缺失在
     `fonts.note` 展示具体替代，不假称小标宋可用。
  4. **A0400 doc-bridge-report profile**：doc-bridge
     `plugins/legal-research/legal-research/references/similar-cases-report-docx.md`
     版式表 1:1（仓库 LICENSE 实为 AGPL-3.0，见 references/doc-bridge/SOURCE.md 登
     记）——A4 上37/下35/左28/右26mm、标题小标宋二号 22pt 居中、一级黑体三号
     16pt 顶格、二级楷体_GB2312 三号缩进、正文仿宋_GB2312 三号固定行距 28pt
     （`line_spacing_pt`）、原文摘引楷体缩进样式、表格表头黑体四号、页码
     「— PAGE —」宋体四号奇右偶左（evenAndOddHeaders + PAGE 真实域）；
     「未明确要求不出也不主动询问」纪律入 SKILL.md（未请求 DOCX 不主动制造产物）。
  5. **A0992 format-audit/format-normalize 子命令**：doc-worker
     `juscite-doc-worker-261205-v1.3.7`（无许可文件 NONE）documentFormat 九文件等价
     规则就近移植（原件整目录复制在
     `plugins/dsh-engine/docs/upstream/doc-worker/main/services/documentFormat/`，
     18 件逐字节等值，登记见该目录 SOURCE.md）——六档规范档数值/白名单/容差
     1:1（FORMAT_PROFILES），审计 findings/summary/cleanupPreview 同语义；归一
     六步（docDefaults 重写/全样式/全部件容器归一，修订段/复杂域段/嵌入对象
     run 跳过并逐项报告）、四类伪清理（fakeIndent/trailingSpace/emptyParagraph/
     fakeNumbering，手打编号转 Word 原生编号挂接）、写盘前零改动断言
     （assertTextZeroChange 流式差异对齐移植，断言基准原件=docxZeroChange.shared.js
     JS 原件）；只选 page 不动正文/表格；未选 cleanup 而可见文本改变拒绝输出
     （不产半个文件）；断言只证文本检查范围（document.xml w:t 拼接），域更新/
     分页不在范围（如实标注）。
  6. **A0160 word-to-markdown 子命令**：docassemble `pandoc.py`（MIT，只引用参
     数语义）word_to_markdown DOCX 直转参数 `--from=docx --to=markdown_phpextra`、
     60s 超时、`\[$\]` 反转义；缺 Pandoc/非零退出/超时具名
     `dependency_unavailable` 并删除半成品，不产假成功文件；MD 产物不覆盖 DOCX。
- skill_runner.py：`ensure_pandoc()`（P02-W06 A0160）——打包 Pandoc 路径探测
  （受控目录 `<resources>/office-runtime/pandoc/pandoc[.exe]` 随包分发 >
  JUSCITE_PANDOC env > 开发态 PATH），缺失/非零退出具名
  `dependency_unavailable`；`dispatch` 对 `docx word-to-markdown` 分发前注入
  `JUSCITE_PANDOC`。其余 runtime 逻辑零改动。本机无 office-runtime 打包态时
  走 PATH（2026-12-09 实测 pandoc 3.13 可用）；随包真实捆绑 pandoc 二进制的
  stage 步骤不在本包文件清单内（剩余缺项，见施工记录回传）。
- SKILL.md：新增「多级编号与签名分页」节（模型不再手写编号前缀/传编号模式与
  显式签名分页参数/文字编号只是生成时序号、Word 原生编号可用 OnlyOffice 工具
  明确转换）、「法律意见书」（质量分不显示为法律结论已核验）、「法院排版」、
  「类案检索报告 DOCX」（未请求不主动制造产物）、「格式检查与归一副本」、
  「Word→Markdown（学习的派生读面，与原件更新分别进行）」节；通用 DOCX 子命
  令清单与 profile 列表同步补新条目。
- 本目录其余文件（skill.json / requirements.txt / scripts 其余 worker /
  references / agents / tests）：P02-W06 零触碰。

插件侧同包登记见 `plugins/dsh-engine/PROVENANCE.md`「docs 包 P02-W06」节。

## scripts/macros/Module1.xba + scripts/macros/LICENSE.txt（P02-W07 新增目录，2026-12-10 第二轮）

- 来源仓库：docassemble（MIT，仓库根 LICENSE.txt 实读确认；取证副本
  `<local>/1.法律工作区/竞品情报工作区/产品/juscite线/2-观察/docassemble/20261206_克隆/docassemble`，只读）。
- 原文件：`docassemble_base/docassemble/base/data/macros/Module1.xba`——
  **逐字节复制**（cmp 实测 IDENTICAL，2026-12-10）：sub PysIndexer（原件
  22-39 行，加载文档→.uno:UpdateAllIndexes→store→close）与 sub ConvertToPdf
  （原件 42-193 行）连同文件头 MPL 2.0 / Apache 声明一并保留。
- 原目录（data/macros/）无 LICENSE/NOTICE 原件（实查），按义务把仓库根
  LICENSE.txt 全文复制为本目录 `LICENSE.txt`（MIT, Jonathan Pyle）。
- 取材方式：业主 2026-12-08 定的「复制原件来源只有一家=原件照搬，主审逐文件
  review 并优化」。零适配（除复制外无改动）。
- **2026-12-10 主审改口（业主授权「解决这个」）**：本机 LibreOffice 26.8.1.1
  命令行宏执行面静默失效（首轮施工穷举记录在案：macro:/// 全形态——
  macro-only/file+macro×headless/invisible×引号与系统路径×macro://./
  vnd.sun.star.script×MacroSecurityLevel=0×soffice.bin——宏均无执行痕迹），
  本宏原件**仅作来源留档，不再是执行通道**；目录刷新改走 UNO
  （pdf_worker.py run_refresh_toc：soffice --accept=socket + 独立
  UserInstallation + LO 自带 python uno 客户端，DocumentIndexes 逐个 update +
  原过滤器 store 存回——与 PysIndexer 等价语义）。

## scripts/pdf_worker.py（P02-W07 改动段，2026-12-10 第二轮）

- 本文件为 Juscite 自有 worker（MIT 正本树，无外部复制面，P01-W12 段登记不变）；
  P02-W07（U0343，2026-12-10 改口实现）追加：
  1. `native-export --refresh-toc` 无值开关——转 PDF 前先在任务临时副本上刷新
     目录（shutil.copy2 出副本、独立 UserInstallation、UNO 通道刷新），宏/
     UNO 失败或副本回读不可开给具名 unsupported，绝不带过期目录冒充成功；
     源 DOCX bytes 零触碰。
  2. `refresh-toc` 独立子命令（--input DOCX --output DOCX）——只把任务临时
     副本刷新后的 DOCX staged 原子写到 --output；ok 前置=UNO 报告真实计数
     （indexes/updated）+ 副本可回读（zip 完整含 word/document.xml）；无索引
     记 no-op（detail 照记）；LO 缺失具名 unsupported，普通 DOCX 保存不受阻。
  - 新增 helper：macro_module_source（留档引用）/ docx_opens / lo_python_of /
    run_refresh_toc（UNO_CLIENT_TEMPLATE 内嵌客户端 + 空闲端口 socket + 180s
    超时 + soffice Popen terminate/kill 兜底）。
  - 既有 from-docx（ReportLab bundled）与 native-export 主体路径零改动。

esign docxtopdf.js（AGPL-3.0，复制适配）的转写落点在插件侧
`plugins/dsh-engine/docs/docx-pdf.js`，登记见
`plugins/dsh-engine/PROVENANCE.md`「docs 包 P02-W07」节。

## P06-W11 流水解析和对账

A0383 的 scripts/bank_transactions.py 适配 vendor-registry law-review-local a962ac9a700952934ba2ca680f2f62f656842370 的 app/documents/bank_transactions.py（24–180 行），MIT 原文见 upstream/vendor-registry/LICENSE.txt。保留列映射和 CSV 解析逻辑，改为逐表物理行、借贷视角、日期及分币校验，接入 xlsx_worker.py 的 bank-import。未引入独立账本。

A0250 的 scripts/pdf_worker.py 新增 reconcile-sort。行为参照 element-templatesHybridSystem 4c0ded904c5c63a15c5820ac5e2c9df8c522a596 的 backend/apps/finance_doc_sorting/api、README.md 3、9 行及 services/{classifier,reconciler,exporter}.py。该仓许可有附加条款，未复制实现和资产。

## P01-W09 · 材料 PDF 页级操作与口令隔离

- JS 的入口为 docs/pdf-tools.js、docs/index.js、docs/tools.js、docs/client/docs-client.js 与 workspace/material-jobs.js、workspace/index.js、workspace/client/intake-uploads.js。实际统一由随包 legal_document_formatting/scripts/pdf-bridge.mjs 调用同目录 pdf_worker.py。复用本品当前文书工具、W07 原件台账和 W60 本机 OCR 服务。
- A0687/A0688/A0955 参考desktop-helpers阅卷 1.1.13 的 pdf_worker.py 行为，G039 按doc-heuristics 0.3.24 的独立目录、密码失败语义重做，前两仓许可 NONE。A0944 仅据 cn-doc 0.3.17 的专有脚本 extract_form_field_info.py 与 fill_fillable_fields.py 所对应的功能要求独立实现。无源代码、附带文档、模型或许可文本从这三仓迁入，没有重授许可。
- 独立实现使用随包 pypdf 6.11.0、cryptography 50.0.2、Pillow 12.3.0、ReportLab 4.5.1、pypdfium2 5.15.2 和 Noto Serif SC。许可沿用 Office 运行时各 dist-info 的 LICENSE、licenses/ 及 office-fonts/OFL.txt。pypdf + cryptography 离线装配由 P01-W02 接入，版本与许可随其装配，不另行复制、升级或引入 PyMuPDF。交互表单外观流的公开 API 预查见 https://github.com/pikepdf/pikepdf/blob/main/docs/api/form.md ，本包未使用 pikepdf。

## P01-W50 · A0248、A0252 证据清单与卷内目录

- 对照 20261206 element-templates element-templatesHybridSystem 的 evidence/api/evidence_api.py、models/evidence.py、services/core/page_range_calculator.py 及 services/mutation/evidence_item_write_service.py 的六清单、版本与连续编号要求。实读 LICENSE，MIT 正文后附额外限制。desktop-helpers阅卷 261205-v1.1.13 的 electron/bridge/pdf.cjs 及 sidecars/pdf-worker/pdf_worker.py 仅作目录跨页偏移和选序行为对照，未见复制授权。两者均未复制源码或资产。
- 本地独立实现。cases/evidence-workbench.js 沿现有同库及 EvidenceStore 引用，原件按案件、ID 与内容版本读取。docs/pdf-tools.js、document_skill_execute 与 pdf-bridge.mjs 复用同一工件通道，DOCX 走 P02-W07 隔离转换。pdf_worker.py 用随包 pypdf、ReportLab 和 Noto Serif SC，预留页码栏，按真实字宽一次排定目录行数，再印最终范围并复开核对书签。对照 https://github.com/py-pdf/pypdf/blob/main/docs/user/merging-pdfs.md 。未增加新依赖。

### P01-W50 · A0357 客户证件

来源线索为 20261206_克隆/element-templatesHybridSystem（backend/pyproject.toml 标记 26.52.11）的 backend/apps/client/README.md、models/identity_doc.py、services 证件识别与期限管理相关文件。该副本 LICENSE 署名 Copyright (c) 2026 HuangSong，MIT 正文之后另列自 2026-11-29 起适用且冲突时优先的限制，不按纯 MIT 处理，未复制源码、图像或第三方资产。预查 github.com/juanpcomella/document_scanner 的四角几何思路，未取代码。独立实现自然人五类、法人或组织两类、显式长期与有效期确认、历史文件主体绑定。仅材料输入明确标注或人工确认决定期限，不把 2090 年以后当作长期，不判定法律效力。

在现有 pdf_worker.py 的 process_pdf/cmd_pdf 内，以随包 Pillow、ReportLab、pypdf 做单页 A4 图片合页、透视与重开核验，未引入 OpenCV 或其他依赖。cases/parties.js、client/party-certificates.js 新建登记表与界面，workspace/material-jobs.js 复用 OCR 队列和 pdfPageRecognizer，显式确认后才可向选定模型提交提取日期列表。OCR 与模型候选均未核定，不能确认个人身份或证件真实有效。

## P11-W02 表单、压缩和合卷

legal_document_formatting/scripts/pdf_worker.py、pdf-bridge.mjs、docx_worker.py 和 requirements.txt 复用现有 pypdf 6.11.0、reportlab、Pillow、python-docx 与随包中文字体，增加独立表单外观/展平、压缩收益、页码叠印、AES、保留书签与 DOCX 合并。desktop-helpers阅卷 v1.1.13 source/electron/sidecars/pdf-worker/pdf_worker.py 未见许可，仅参考行为。esign apps/esign/src/utils/acroFieldExtractor.js（根 AGPL-3，例外依原声明）仅参考字段类型。docassemble_base/docassemble/base/file_docx.py:127、util.py:13170（MIT）和补读源码/docxcompose/source/docxcompose-2.2.0 仅核接口。没有搬用上述实现。

Office 内置 Python 的 Lib/site-packages 新增 docxcompose 2.2.0（4teamwork AG，MIT）和 Babel 2.19.0（Babel Team，BSD-3-Clause；另保留 babel/locale-data/LICENSE.unicode），用于 Composer.append 顺序合并 DOCX。只收本机同版本纯 Python 分发中逐件核对 dist-info/RECORD 的 1199 个文件，保留对应 dist-info/licenses/LICENSE、METADATA，排除脚本、缓存和本机安装记录。原发行页 https://pypi.org/project/docxcompose/2.2.0/ 和 https://pypi.org/project/Babel/2.19.0/ 。保留原字节，未宣称已从网络复核 wheel 签名。

可选 PDF/A-2b 路径仅调用受信宿主另配的 Ghostscript、RGB ICC、Java 与 veraPDF CLI。它们不随本包再分发，缺件时明确拒绝归档。合成验证用 veraPDF 1.30.4 的清单入口 org.verapdf.apps.GreenfieldCliWrapper。可见链接仅在归档临时副本加 Print，隐藏链接拒绝。外部工具来源 https://github.com/ArtifexSoftware/ghostpdl 和 https://github.com/veraPDF/veraPDF-apps 。

## P11-W03 · 文档批转

legacy_office_worker.py 在既有转换器上加入独立配置目录、显式目标名、受控进程树停止和批量 JSON 协议。新增 convert-bridge.mjs 是两插件共享的本地脚本，基于原 pdf-bridge.mjs 的隐藏进程及独立路径约定自行编写。仅使用随包 Python、Pillow、pypdf 与标准库，沿用原资产许可。Windows 仅执行本机 LibreOffice 的 soffice.com，不分发 LibreOffice。每组最多 25 个 Office 输入，逐项验文件格式并在临时目录内生成，再由调用插件登记。旧 DOC 可能经本地引擎丢失末尾表格排版，需核对原件。ZIP 名称只作结果元数据，展开仅写编号文件。

### P02-W15 · 2026-12-14

原 scripts/docx_worker.py 新增 assemble_blocks，输入已核案件块和模板配置，在本地内存中装配 DOCX。历史报告同入口使用 openpyxl 和 ReportLab，PDF 通过 pypdf 读验。仅使用随包现有依赖，不加载外部源模板，不修改原模板命令。行为对照为billing-ref的阅卷任务及 cn-doc 的块排版，未复制其实现和资产，授权边界及对应文件见插件 PROVENANCE.md 的 P02-W15 条目。

## scripts/upstream/marisol/（P01-W15 复制后适配，2026-12-19）

- 来源仓库：`docassemble`（本地取证副本：
  `<local>/1.法律工作区/竞品情报工作区/产品/juscite线/2-观察/docassemble/20261206_克隆/docassemble/`，只读）。
- 许可：**MIT**（仓库根 `LICENSE.txt` 原样复制为 `scripts/upstream/marisol/LICENSE.txt`；原
  `marisol/__init__.py` 的 `__license__ = "MIT"` 与作者通知原样保留，不标其他宽许可）。
- 原文件：
  - `docassemble_base/docassemble/base/bates.py`（23 行；`def bates_number(...)` 原签名保留）
  - `docassemble_base/docassemble/base/marisol/marisol.py`（416 行；Marisol/Document/Page/BatesOverlay/… 原类结构保留）
  - `docassemble_base/docassemble/base/marisol/__init__.py`（原样复制）
- 取材方式：业主 2026-12-08 定的取材方式——来源照搬后适配；本目录为综合优化后的一套实现。
- 改了什么（集中令：集中登记来源，改过的原文件不加文件头来源声明）：
  1. 页坐标：原实现取 `MediaBox[2]/[3]`（右上）并忽略 CropBox 原点与 `/Rotate`；改为按实际
     `CropBox` 宽高与 `/Rotate`（90/270 交换宽高）构造显示方向 overlay canvas，pikepdf `add_overlay`
     按显示方向 1:1 叠印——90/270 旋转页、非零 CropBox/MediaBox 页编号落预期角；
  2. 字体：原实现只 `setFontSize`（默认 Helvetica）会让中文前缀丢字；改为注册随包
     `NotoSansSC-Regular.ttf`（同一 docs 客户端 vendor 随包字体，不新复制资产）为 `JusciteBatesSans`，
     `setFont(BATES_FONT_NAME, font_size)`；字体缺失时具名失败而非静默丢字；
  3. 默认值：原 `area/offset_horizontal/offset_vertical/font_size` 默认 None 会崩；补为显式默认
     `BOTTOM_RIGHT`/15/15/12；`bates_number` 保留原参数名/顺序与连续跨件编号语义（`start_number` 跨件累加），
     仅改为返回 `m.save()` 的 `[(filename, ok)]` 逐件结果，不让 `("EXISTS", False)` 被当成功；
  4. `bates.py` 导入由 `from docassemble.base.marisol import ...` 改为相对导入（复制到 upstream 后路径适配）；
     `Marisol.save` 默认线程数上限 8（保存语义不变）。
- 依赖：pikepdf（MPL-2.0；P01-W07 已随 `resources/watermark/py311-site` 铺入现 Office 依赖闭包）、
  Pillow/lxml/packaging 与 ReportLab 4.5.1（现 Office runtime 已有），不新增服务或第二引擎。

## scripts/pdf_worker.py 的 bates 子命令（P01-W15 改动段，2026-12-19）

- 本文件为 Juscite 自有 worker；按现有 `cmd_from_docx` 样式新增 `cmd_bates`/`main` 挂 `bates` 子命令：
  `--input` 有序源 PDF（可重复或 JSON 清单）`--output-dir` `--prefix --digits --start --area --horizontal
  --vertical --font-size` 全显式默认、`--preview-only`；调 `upstream/marisol/bates.py` 的 `bates_number`
  逐件连续编号；逐件输出 `{sourceFid, revision, sourcePage, bates, outPath}` 清单；坏 PDF/同名输出/
  任一文档失败回逐件命名错误（partial/error，不冒充全成功）；源件不覆盖、输出在受控目录；产物 PDF 嵌
  NotoSansSC。逐件编号用固定号段占用（同输入同参数重跑全部命中同名碰撞）。不新造 PDF 引擎或服务。

## scripts/docx_worker.py 的 OOXML 有界预检（P07-W14 改动段，2026-12-20）

- 来源：legal-sidecar（Apache-2.0；`竞品情报工作区/产品/juscite线/2-观察/legal-sidecar/20261206_克隆` 在档）
  `src/legal-sidecar/source_adapters.py` 的 `_validate_archive_inventory`/`_xml` 两函数就近复制并收口到
  本 worker 输入外边界（主入口 parse_args 后、打开 zip 前）：完整 ZIP inventory（重复成员/路径穿越/
  符号链接/加密/名称非法/单体或累计解压超限/超压缩比）与全部 XML/rels 有界解析（体积/DTD/实体/
  节点数/深度）分别具名拒绝；只读不改原件；上限固定真实值只在这一处（与 A0178 压缩包边界合一，
  不层层加验）。defusedxml==0.7.1 固定入本目录 requirements.txt（同 Office 离线 CP311 staging；
  现有 python-docx/lxml 不动）；环境未装配时以标准库 ET + 显式 DTD/实体拒绝兜底（仍具名拒 DTD，
  不放宽）。本文件原有 `--engine`（P03 DOCS-TEMPLATE-BATCH-01）等改动原样保留。
