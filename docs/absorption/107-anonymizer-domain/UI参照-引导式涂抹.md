# UI 参照：「引导式涂抹」交互形态（票面落点列2 → V04 人工复核面候选，供业主另裁）

> 票面落点列2原文：「『引导式涂抹』交互形态记 UI 参照（V04 人工复核面候选，供业主另裁）」。
> 本件=该形态的交互/安全做法账（来源=yangyc03 local-redaction-assistant 的本地网页四件），
> **juscite 本票零施工**；V 族（人工复核面）是否立项由业主按本参照另裁。
> 对照列（铁律⑤）：①juscite 既有面=壳内无同类「文档级逐处确认」面（M06 脱敏模块为
> 页面域/进程治理面，非本文档流确认面——批4 台账口径）；②生态件受红线禁直装；③本票零新通道。
> 来源证据全带 file:line；路径基 `Y` 同《做法底稿》。

---

## 一、总形态：单文件本地网页，回环绑定+令牌门+人工逐步确认

- **载体**：Python 标准库 `http.server` 起的本地网页（零前端框架零依赖，THIRD_PARTY_NOTICES.md:3
  「网页界面使用 Python 标准库以及原生 HTML/CSS/JavaScript」），**只绑 127.0.0.1**
  （Y\scripts\web_app.py:71-81 `LocalWebServer.server_bind` 强制 server_name="127.0.0.1"；
  :914 绑定参数 `("127.0.0.1", args.port)`；:924 终端提示「bound to 127.0.0.1 only」），
  端口 0=随机（tools\启动本地脱敏网页.bat:47,53,59,64 四分支均 `--port 0`）。
- **会话模型**：一次处理一份文件（SKILL.md:63「一次处理一份 DOCX、PDF 或图片」）；
  上传进本次临时工作区，下载产物后服务退出时清理（SKILL.md:63）；关浏览器不停服务，
  网页显式「关闭服务」或杀启动窗口（README.md:33）。
- **安全面五件**（web_app.py / local_cleaning_selector.py:44-118 同款）：
  1. URL 令牌：`secrets.token_urlsafe(32)` 生成，页面与 API 全走 `?token=` 校验，
     恒时比较 `secrets.compare_digest`（local_cleaning_selector.py:51）；
  2. Origin 校验：POST 校验 Origin 头须等于服务自身 origin（:86 + web_app.py:344 _validate_origin）；
  3. 响应安全头：`X-Frame-Options: DENY` + `X-Content-Type-Options: nosniff` +
     `CSP: default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`
     + `Cache-Control: no-store`（local_cleaning_selector.py:57-60）；
  4. 请求体上限：确认请求 ≤4096 字节（:99-100）、选择请求 ≤256KB
     （local_term_selector.py:20 MAX_REQUEST_BYTES）、上传有限制（web_app.py:634
     _handler_factory max_upload_bytes 形参）；
  5. 超时兜底：确认页 30-7200 秒窗口，超时返回 `cleaning_timed_out`（:123,134-137）。

## 二、四步交互流（上传→逐处确认→生成→下载）

### 步1 上传面（assets\web-ui 三件 + web_app.py:379-474）

- 表单上传 DOCX/PDF/图片 → multipart 安全解析（web_app.py:379 _parse_upload）+
  文件名规范化（:106-111 _normalise_upload_filename——去路径成分只留名）；
- 上传后按类型分双流程：DOCX 候选会话（:257-295 _prepare_docx_candidates）/
  PDF·图片视觉会话（:297-322）；
- 引擎以**子进程隔离**执行（:475-488 _run_subprocess timeout 600s），服务崩溃不连坐。

### 步2 逐处确认面（occurrence 级=「引导式涂抹」的本体；local_term_selector.py 411 行 + assets\term-selector）

- 服务端扫描产出候选清单（docx_clean_copy.py:356-432 scan_docx_occurrences），网页只展示
  `public()` 安全字段：id/类别中文标签/规范化显示值/部件范围（正文表格/页眉/页脚/脚注/
  尾注/批注，docx_clean_copy.py:138-149 _part_scope）/是否支持自动替换/是否高置信可自动/
  表格行列坐标（:89-100）——**原值 raw 永不出服务端内存**；
- 用户逐处勾选 + 按类手工补词（manual_additions，local_term_selector.py:71-81 归一校验：
  词长 2-80、每类 ≤100）+ allowlist 豁免；
- 表格逐表动作：每表 `T0001` safe ID，只展示行数/单元格数/识别出的合计行编号
  （docx_clean_copy.py:126-135 TableRef.public()），动作二选一：`term-only`（只替换词项）
  /`clear-detail-rows`（保留表头与含合计/总计/总数行、清空其余行文本节点）
  （:68-70 + policy §7）——**清空不删行列不破格式**（policy §7「清空操作不得删除行列、
  合并关系、宽度、边框、底纹或段落格式」）；
- 提交侧校验：occurrence_id `^O\d{6}$`/table_id `^T\d{4}$` 闭集格式（local_term_selector.py:22-24）、
  选择必须命中已出候选集（:82-108 _validate_selection）、表格动作须在已出表集合内
  （:152-165）——**服务端不信客户端回传的任何业务值**；
- 确认语义：`term_selector_terms_confirmed` 才继续，取消/超时=零写面退出
  （guided_redactor.py:319-321）。

### 步3 生成面（两道确认）

- DOCX：确认后 create_template_copy 字节级成稿+OOXML 校验+残留审计+Word 原生闸
  （docx_clean_copy.py:649-756；失败即删临时件 fail-closed :725-736）；
- PDF/图片：区域框选（local_region_selector.py 418 行+assets\region-selector——页面渲染
  预览图，人工画框，regions 原子写本地 JSON :57-75）后**还有一道「生成前二次确认」**
  （guided_redactor.py:524 `generation_confirmation_required=True` → :532-534 状态非
  `region_selector_generation_confirmed` 即零产物退出）——存区域≠同意生成；
- PDF 产物边界：页面图片化后烧录黑框的**视觉副本**，非真 PDF redaction；图片产物=去元数据
  PNG（SKILL.md:126-131「PDF 输出是页面图片化后烧录黑框的视觉副本，不是真 PDF redaction」；
  config :189-193 四不做：no_ocr/no_auto_detection/no_true_pdf_redaction/never_overlay）。

### 步4 下载/报告面（零原值报告）

- 产物=安全编号副本（`F000001_脱敏版.docx` 等）；报告只含 safe ID/状态/数量/安全错误码/
  残留统计+显式 `raw_values_recorded=false` 字段族（guided_redactor.py:157-186）；
- 输出目录落云同步路径（onedrive/icloud/dropbox/cloudstorage 子串命中）时打印警示
  「keep local-sensitive artifacts local」（:46,142-143,605-606 output_may_be_synchronized）；
- 批量形态（≤30 份 manifest）产物树固定五目录 redacted_files/review_pdfs/review_book/
  reports/logs（SKILL.md:113-120）+逐份 Word 原生 PDF+集中复核册（动态封面+safe ID 分隔页
  +page_map.json 页码映射，policy §12）——复核册**不含原始文件名/路径/候选值**（:160）。

### 附：修订/批注清洁确认页（local_cleaning_selector.py，四件之外的第五个小面）

legal-template 流程的前置闸：文件带修订/批注时，独立小页展示**数量**（不展示正文，
:76-81 /session 只出 revision_nodes/comments 两个计数）、两个复选框（接受全部修订+关闭
继续跟踪 / 移除全部批注）、确认后只对**安全编号临时副本**执行 Word 原生清洁
（guided_redactor.py:268-302：确认→create_clean_copy_with_word→清洁后复审修订节点
不为零即停 `docx_revision_or_comment_nodes_remaining`）。「不得用正则或普通 XML 逻辑
静默接受修订」（policy §3:30）——修订处置必须人工确认+Word 原生执行，是本参照里
**最值得单独立规**的一条。

## 三、V04 候选价值评估（供业主另裁的对照表）

| 参照做法 | V04 人工复核面的可取处 | 移植代价/边界 |
|---|---|---|
| occurrence 级逐处确认（ID 化、原值不出服务端） | 「复核者见 ID+显示值、系统内存持原值」的出域面收窄范式，普适于一切人工复核面（不限于脱敏） | juscite 壳已有审批门/审批 parking 范式（I-3），ID 化中间态可与既有 ApprovalGate 对接，非新机制 |
| 回环绑定+令牌+安全头+请求上限+超时 | 本地临时服务的安全姿态基线 | juscite 壳 IPC 面（channels 白名单）可替代回环网页——**形态参照不等于要起网页**；壳内实现走既有 IPC 通道 |
| 逐表 term-only/clear-detail-rows 两动作 | 表格脱敏的交互语义清晰（保表头合计、清明细不破格式） | 需确定性问题对拍（合计行识别「合计/总计/总数」三词表是否够我方案卷） |
| 区域框选+生成前二次确认 | 「存草稿≠同意产出」的两道确认语义，可推广 | PDF 视觉副本路线依赖 PyMuPDF（AGPL/商业双许可，**许可闸待业主**，THIRD_PARTY_NOTICES.md:5-10） |
| 清洁确认页（修订/批注数量-only 展示） | 「展示数量不展示内容」的隐私最小化展示范式 | 可直接并入壳内既有复核叙事 |
| 批量 manifest owner-only+≤30+逐份原件 hash 断言 | 批量面的边界纪律基线 | juscite 侧批量语义须对 M06 页面域/派生导出既有面对拍后另裁 |

## 四、结论与待裁

- **本票对 V04 的交付=本参照账**（形态/安全/语义全量在案），juscite 仓零代码（DoD2）；
- **待业主三问**：①V04 是否立项「文档级逐处确认」人工复核面（立项则按对照列走壳内
  IPC+既有审批门，不起第二网页服务）；②PDF 视觉脱敏路线是否引入（引=先过 PyMuPDF
  许可闸）；③「修订必须人工确认+原生 Word 清洁、禁 XML 静默接受」是否立为壳侧
  文书处理通则。
- 上述三问任何一问立项，施工归宿按功能模块登记单纪律走准入闸对照（甲栏/乙栏归栏+
  anonymizer 唯一通道红线复核）后另行开票；本票不开施工票。
