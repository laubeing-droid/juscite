# 红线断言：anonymizer 零第二通道（DoD2 负向检查实跑记录）

> 票面🔴红线：「**不得成为 anonymizer 之外的第二条脱敏通道**（工作区红线：原件与身份映射
> 不出 anonymizer）。本票产物=做法参照清单……Juscite 仓零脱敏代码。」
> 本件=2026-11-25 施工日对四件底稿（README.md / 做法底稿-成对脱敏还原.md /
> UI参照-引导式涂抹.md / 本件）的负向 marker 扫描与零代码变更核对的**实跑记录**。
> 断言文档自身为 marker 定义载体，扫描豁免本件正文（#106 先例同口径）。
> 全部命令为只读（grep/find/git status），扫描指令与 hit 数逐条在案。

## 断言族 A：Juscite 仓零脱敏执行件（零代码变更）

- **A1 交付目录零执行件**：`find docs/absorption/107-anonymizer-domain -type f
  ( -name "*.py" -o -name "*.js" -o -name "*.mjs" -o -name "*.bat" -o -name "*.cmd"
  -o -name "*.ps1" -o -name "*.sh" ) | wc -l` → **0**（四件全为 .md 文档）。
- **A2 全仓工作树核对**：`git status --short` → **恰 1 行 `?? docs/absorption/107-anonymizer-domain/`**
  （本票交付目录；全仓零修改、零删除、零新增源码文件；他人未提交工作树原样保留——
  本票对其零触碰）。
- **A3 结论**：本票对 Juscite 仓的变更面=纯文档四件；**零脱敏代码、零注册面、零装载面、
  零通道面**进仓。脱敏执行面唯一归属=legal-cn-anonymizer 仓（工作区红线）+登记单
  「anonymizer 脱敏插件（既有）」行（插件侧动作归属待业主裁定，README §五/§六.7）。

## 断言族 B：零源件代码转录（做法参照≠代码搬运）

- **B1 marker 集（正式 28 项，源件代码定义/调用形态，若出现=转录事故）**：
  `def replace_in_doc` / `def replace_para` / `def fix_docx_rels` / `def load_reverse_dict` /
  `def sanitize_docx` / `def parse_args` / `PatternFill(` / `ws.merge_cells` / `ws.append(` /
  `load_workbook(` / `zipfile.ZipFile(` / `doc.part.comments_part` / `ElementTree.fromstring` /
  `ThreadingHTTPServer(` / `secrets.compare_digest(` / `para.runs[0]` / `sorted(replacements.items` /
  `select.select([sys.stdin]` / `qn('w:ins')` / `sys.argv` / `os.makedirs` / `re.finditer(` /
  `json.loads(` / `arch.read(` / `source_zip.infolist()` / `tempfile.TemporaryDirectory` /
  `writestr(` / `iter_rows(min_row`。首轮实跑 18 项中含 2 处笔误 marker（`para.runs\[0\]`、
  `q](n('w:ins'))`——正则转义符误入 -F 字面模式=无效 pattern），发现后以字面量补正重扫
  （补正轮 12 项+两笔误项正确形态），终态=正式 28 项（改口公开在 §改口披露.1）。
- **B2 实跑**：对三件非断言底稿 `grep -rF -c <marker>` 逐项计数求和——
  终扫 **28 项 × 3 件 = 0 hit 全绿**（首轮 18 项 0 hit、补正轮 12 项 0 hit、终扫合并复核 0 hit）。
- **B3 豁免口径**：判读台账必需的**文件名+行号引用**（如 `word_desensitize.py:52-103`）、
  **API/函数名提及**（如 `secrets.compare_digest`、`_validate_origin` 的名字级引用）、
  **自写 schema/表格表达的结构**（如占位符语法表、词典 JSON 字段表）——三者是做法参照
  的正当形态，非转录；转录判定以「代码块形态的源件语句复制」为准，零出现。

## 断言族 C：零外部通道形态（两源件本为本地-only，底稿不得引入任何通道）

- **C1 marker 集**：`https://` / `http://` / `fcapp` / `fuxi` / `vpc` / `API_KEY` / `api_key` /
  `Authorization` / `Bearer` / `.env` → 对三件非断言底稿 `grep -rF -c` → **全部 0 hit**。
- **C2 `127.0.0.1` 5 hit 披露（非通道，豁免具名）**：README.md:69,73 + UI参照:15,16,17——
  五处均为**被参照工具自身防御姿态的描述**（回环绑定=防外连的安全设计参照本体，
  属 UI 参照的核心参照点），非任何对外服务端点/凭据形态；loopback 绑定不是出域通道，
  记录它正是参照目的。上游台账记挂的 zhihe-027/028 VPC 检索端点属**其他包**（非本票
  吸收对象），本底稿零涉——`fcapp`/`fuxi`/`vpc` 三 marker 0 hit 即其负向实证。
- **C3 源件本地-only 立场的正向印证**：yangyc03 SKILL.md:34「本地运行：不联网、不调用
  云端 OCR 或外部 API」+ README.md:10「不调用云端 OCR、外部 API 或网络服务」——
  参照对象的立场与工作区红线同向，底稿全程零通道形态引入。

## 断言族 D：原件与映射不出域（正向纪律在位）

- **D1**：工作区红线表述在底稿具名：README.md 头注+§五对照列、《做法底稿》§二.1/§二.3
  （源件 INSTRUCTION.md:192「禁止以对话方式输出任何对照字典……只能写入敏感词表 Excel
  落盘」=红线同向印证）、《做法底稿》§三.3（「若引词表协议，词表分级=案件数据，必须
  不出 anonymizer 域」）。
- **D2 映射策略钉**：本底稿建议的「脱敏版+词表」双产物成对协议，其词表=映射载体，
  **归宿=anonymizer 域内受控归档，不进对话、不进报告、不进 Git、不外发**——
  《做法底稿》§三.2/§三.3 两处具名；任何施工票引用该协议时本钉自动随行。
- **D3**：四件底稿零「原件/映射外发」语义（`外发`/`导出到`/`上传到云` 类建议零出现——
  C1 的通道 marker 0 hit 侧证）。

## 断言族 E：蒸馏区只读（DoD2 后半）

- **E1 命令面**：本票对蒸馏区（legal-cn-distillation工作区）与竞品区全部操作为
  `ls / find / wc -l / grep / sed -n / awk / cat / head / Read 工具`——清单在会话在案，
  零写命令、零移动、零删除、零执行源件脚本（纯静态摸底，README §六.4 同口径）。
- **E2 副产物落点**：扫描/断言类中间过程全部为会话内命令直出（本票未建任何 scratch
  脚本文件；#106 曾落 %TEMP% scratch，本票连 scratch 都零落盘）。
- **E3**：源件（zhihe-003 五件、yangyc03 插件 34 件）零进产品仓——A2 的 git status
  单行产物+目录清单四件即证。

## 门禁/探针口径（如实记）

- probe-* 门禁五件套：**NOT_RUN**——本票零代码变更（A 族实证），无新面无漂移，
  非门禁票；#104（aedb1e61）/#105（e9d5330e）/#106（53a57e4f）三先例同口径在案。
- 推送/PR/tag：**零 push 零 PR 零 tag**（红线原文）；本地 commit 具名票号，票 open
  待推送授权。

## 改口与偏差披露

1. **B1 首轮两 marker 笔误**（`para.runs\[0\]`/`q](n('w:ins'))` 带了正则转义符进 -F 字面
   模式=无效 pattern）：发现即以正确字面量补正重扫，两 marker 正确形态 0 hit；
   终态 marker 计数口径=正式 28 项（首轮 18+补正轮 12-2 笔误重复）；
   改口公开记录于 B1/B2 与本节，无结论性影响。
2. **C2 五处 127.0.0.1 命中**：判定为安全姿态参照本体（豁免具名见 C2），不作改稿；
   与 #106 首轮「域名不录」改口不同性质——loopback 非外部服务端点。
3. 其余无偏差；四件底稿一次成稿零返工。
