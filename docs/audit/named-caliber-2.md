# 具名口径审计 · 后半（C2 / C3 / C4 / D2 / I1）

日期：2026-11-15 · 审计员：具名口径审计员（只读 + 只写 .tmp-bughunt/）
对象：`docs/feature-test-report-0.2.0.md` 对应行 vs `juscite-Kun版` 原版实现（只读）
口径：① 现在降级到什么程度 ② 离全量差什么 ③ 全量目标深度（后续施工验收底册）
红线遵循：四参照目录只读未写；零 KEY 值；escalation 未触发；仓内 tracked 文件零改动。

---

## 0. 先读：两个横切事实（影响全部五项的定性）

### 0.1 "repo 源码" 与 "打包树" 是两个不同的降级态

- **repo 源码**（`runtime/src`，探针对象 `runtime/dist`）：http-server.ts:330-373 注册了 35 条 501 具名 stub，capabilities 如实报 unavailable（http-server.ts:184-196）。
- **打包树**（`packaging/out/app-dir/resources/app.asar.unpacked/juscite/dist/server/http-server.js`，即功能测试报告 §0 所称"未入档重打包树"）：共 261 行（repo 版 375 行），**没有任何 knowledge / skills / attachments / data-compliance 路由**（grep 命中 0 条 stub 注册；`not_implemented` 仅出现在 thread 族 stub :247-260），且 **capabilities 谎报** `skills/attachments/memory/knowledge/mcp/delegation: { status:'available', enabled:true }`（打包树 http-server.js:150-155）；`/v1/usage` 在打包树仍是 stub（:259），repo 已实现。

**实测取证（本轮跑的）**：
```
$ grep -c "knowledge"    …/app-dir/…/cli/serve-entry.js        → 0
$ grep -c "not_implemented" …/app-dir/…/cli/serve-entry.js    → 0
$ grep -n "knowledge|skills|attachments|data-compliance|not_implemented" …/app-dir/…/server/http-server.js
  → 仅 :247 stub 工厂 + capabilities 谎报三行，无五项路由
```
F2 启动 ERROR `no route /v1/knowledge/tree`（报告 §1-4/E-6）的机制由此闭合：**打包态 runtime 落 404 分支**（repo 版会被通配 stub 接住返回 501）。报告五行的"✅具名（autoRun#7）"判定只对 repo `runtime/dist` 成立，对打包树不成立——打包态是**裸 404 + capabilities 谎报 + turn 附件静默透传**（打包树 :220-228 startTurn 不检查 attachments，`attachmentIds` 直接透传）。这是报告 E-3（产物链漂移）的行为级深化，五项定性均需按双态记录。

### 0.2 壳侧消费面完好（五项共用的前提）

现产品壳 bundle（app-dir `resources/app.asar`，171,467,122 B，`grep -a` 实测）IPC/HTTP 标记全在：
`data-compliance:status`×4、`skill:list`×3、`skill:read-file`×3、`skillhub`×9、`learning-iteration`×25。
→ 壳侧 UI/IPC 面是 ✔ 自动保留项，五项的施工范围只在 runtime 侧端点 + 服务层。

### 0.3 本轮实测命令记录

起服务（零 KEY、stub delegate、临时 data-dir、零额度消耗）：
```
cd juscite/runtime && JUSCITE_DELEGATE=stub node dist/cli/serve-entry.js --insecure --port 18099 --data-dir <.tmp-bughunt/audit/tmp-rt-data>
→ JUSCITE_READY {"service":"juscite","mode":"serve","port":18099}；delegate=stub
```
curl 全部端点（结果散见下文各行；测毕杀进程、删临时目录）。中文 query 必须 URL 编码（裸非 ASCII 被 Node http 传输层 400 拒绝，与路由无关）。

---

## 1. C2 知识库

**报告行**（feature-test-report-0.2.0.md:91）：✅具名——"knowledge 全路由 501 具名 stub；F2 的启动 ERROR 为其直接后果"。
**清单行**（feature-checklist.md:42）：sync/search/agent-sources/retrieve/diagnostics/tree；folder/file 管理；L1-L5 分层。具名后置（决策 #9）。

### ① 现在降级到什么程度

- **repo 源码**：4 条通配 stub（http-server.ts:358-361，`/v1/knowledge/:action` 与 `/:action/:sub` 各 GET/POST）接住全部原版路径形状。本轮实测 9 个代表性端点（tree / search / retrieve / diagnostics / agent-sources / file / file/extract-text / sync POST / folder POST）**全部 501 `not_implemented`**，包括 4 段路径 `file/extract-text`。capabilities.knowledge 如实 unavailable（实测回显）。诚实降级，达标"stub 在位且如实"。
- **打包树**：无任何 knowledge 路由 → 壳的学习迭代（learning-iteration，调 `/v1/knowledge/tree`）与知识库 UI 每次调用落 **404**（F2 启动 ERROR 直接机制）；capabilities 谎报 available。**不诚实降级**。
- **实现深度 = 0**：无存储、无索引、无分层、无检索、无文件管理、无模型工具。原版 dist `knowledge/` 目录 18 个文件（约 3,100 行）在现仓无对应物。

### ② 离全量差什么（原版证据：`juscite-Kun版/juscite/dist`）

| 层 | 原版实现 | 现状 |
|---|---|---|
| HTTP 端点 | 14 条（routes/index.js:129-198）：sync POST / search GET / agent-sources GET / retrieve GET / diagnostics GET / tree GET / folder POST / file POST / file GET / file DELETE / file/extract-text GET / file/absolute-path GET / move POST / classify POST | 0（stub） |
| 存储 | `knowledge/knowledge-store.js`（1303 行）FileKnowledgeStore：managed root `{rootDir}/files`；index.json 内存索引 + sqlite-fts5 双路（`knowledge-sqlite-index.js:358,375` FTS5 虚表、`:200-202` bm25 排序）；≥2000 文件自动切 sqlite（store:62 `AUTO_SQLITE_FILE_THRESHOLD`）；sync 默认 2 万 / 上限 5 万文件（store:59-60，contracts KNOWLEDGE_SYNC_MAX_FILES=50_000）；chunk 2400 字 / 重叠 240（store:65-66）；跳目录/扩展名清单（store:30-56）；分类缓存 500 项 + 模型分类 18s 超时（store:69-72） | 0 |
| 检索 | `knowledge-retrieval-pipeline.js`（266 行）：多查询规划（query-planner）→ RRF 融合（K=60，:8,211-251）→ meta.json sidecar 过期/废弃过滤（:187-209）→ 8000 字上下文 / 12 源上限（:6-7）→ badge 标注（时效/废弃/可信度，:154-168） | 0 |
| 分层 | `knowledge-pyramid-router.js`：L1 原则/L2 架构/L3 规范/L4 实现/L5 经验 + 关键词路由规则表；**法律查询豁免自动分层**（pipeline:30-37，防工程分层误伤法律语料） | 0 |
| 模型工具 | `adapters/tool/knowledge-tool-provider.js`（493 行）14 个工具：knowledge_auto_retrieve / _citation_verify / _classify / _create_folder / _delete / _diagnostics / _legal_external_sources / _list_tree / _move / _read_file / _search / _sync / _write_file / _writing_style | 0（B1 MCP 批次耦合） |
| 循环守卫 | loop/agent-loop.js:1047-1081 `hasUsableLocalKnowledgeEvidence`（文档任务必须先取得本地知识证据）；:638-649 knowledge shell 旁路拦截（禁直接 find/grep 知识库目录批量扒 PDF） | 0 |

### ③ 全量目标深度（验收底册）

**端点 × 14，方法与响应形状**（契约=原版 `contracts/knowledge.js`，逐字段）：
- `POST /v1/knowledge/sync` req `{roots?: string[≤20], maxFiles?: int≤50000}` → `KnowledgeSyncResult{syncedAt, roots[], documentCount, chunkCount, skippedCount, candidateFileCount, attemptedFileCount, failedFileCount, truncatedFileCount, truncated}`（contracts/knowledge.js:84-95）
- `GET /v1/knowledge/search?q&top_k≤20&include_content` → `{query, hits: KnowledgeSearchHit[]}`；Hit = `{documentId, chunkId, title, path, relativePath, category?, tags?, keywords?, score, rankReason?, snippet, content?, layer?}`（:61-76）
- `GET /v1/knowledge/agent-sources?q&top_k≤6`（include_content 恒 true）→ `{query, sources[]}`
- `GET /v1/knowledge/retrieve?q&max_chars≤20000&exclude_expired&path_prefix?` → `KnowledgeRetrievalResult`（见 C3 节）
- `GET /v1/knowledge/diagnostics` → `{knowledge: KnowledgeDiagnostics}`（11 字段，:96-109）
- `GET /v1/knowledge/tree?prefix?` → `{nodes: TreeNode{name,path,kind:file|folder,extension?,sizeBytes?,updatedAt?,children?}[]}`（:111-119）
- `POST /v1/knowledge/folder` `{path}`；`POST /v1/knowledge/file` `KnowledgeFileContent{path, content, encoding:utf8|base64}`；`GET /v1/knowledge/file?path&encoding`；`DELETE /v1/knowledge/file?path`；`GET /v1/knowledge/file/extract-text?path`（pdf/docx/xlsx）；`GET /v1/knowledge/file/absolute-path?path` → `{path, absolute}`；`POST /v1/knowledge/move` `{sourcePath, destPath}`；`POST /v1/knowledge/classify` `{paths[≤500]?, targetRoot?, dryRun}` → `{moved[{sourcePath,destPath,category,reason}], skipped[{path,reason}], dryRun}`（:120-150）
- 错误语义：store 未配置时 503 unavailable（routes/knowledge.js:20 等每 handler 首行）；参数不合 zod → 400 validation + issues。

**行为断言（施工验收时逐条跑）**：
1. 14 端点全通（含 4 段 extract-text），capabilities.knowledge=available；
2. sync 后 diagnostics 计数自洽（documentCount/chunkCount/truncated 联动）；
3. search 中文 query（URL 编码）命中含 layer 字段；retrieve 上下文 ≤ max_chars 且来源数 ≤12；
4. 过期/废弃 meta.json 的文档在 exclude_expired=true 时被滤除；
5. 壳 learning-iteration 启动零 ERROR（F2 收敛判据）；壳 UI tree/sync 调用 200；
6. spec §9 红线：检索注入 ≤2000 token / top-N 精要（spec-shim-runtime.md:167,172）；
7. 法律查询不走工程分层自动路由（pipeline:30-37 行为）。

---

## 2. C3 知识检索引用

**报告行**（:92）：✅具名——"清单具名'随 C2'；同族 stub 在位"。
**清单行**（:43）：GB/T 7714 citation 字段、LegalSearchResult(sourceType/authority)。具名后置：随 C2。

### ① 现在降级到什么程度

随 C2 同族：repo 侧 retrieve/agent-sources 501（实测）；打包侧 404。**引用子域实现深度 = 0**：citation-engine（GB/T 7714 格式化）、citation-verifier（草稿引用核验）、legal-external-search（外部法源检索）三件全缺。报告行"随 C2"口径成立，无独立偏离。

### ② 离全量差什么（原版证据）

- **GB/T 7714-2015 引擎**（`knowledge/citation-engine.js`，214 行）：9 种文献类型标记（J/M/Z/C/D/EB/OL/S，:10-21）+ 每类型格式模板（:25-51）；来源类型探测链 tags→category→扩展名（:85-110，含"案例判例→legal_case、法规规范→legal_statute"映射表 :74-81）；轻量正则抽取器：DOI / 年份 / 期刊名（"载《X》"模式）/ 作者（:165-202）；`buildBibliography` 生成"## 参考文献"编号目录（:145-159）。
- **引用核验器**（`knowledge/citation-verifier.js`，324 行）：`extractCitations`（从草稿抽 [n] 引用）/ `parseCitationIndices` / `extractReferenceEntries` / `matchCitationToDocument`（bigram 相似度 :121）/ `verifyCitation` / `verifyPaperCitations`（草稿全量核验 :229）——防模型编造引用。
- **外部法源检索**（`knowledge/legal-external-search.js`，612 行）：NPC 国家法律法规数据库策略化检索（buildNpcStrategies :162、searchNpcByStrategy :223）、法规 docx 下载+按"第X条"切分定位条文（:253-328）、历史沿革状态（废止/失效/修订判定 :161）、`LegalSearchResult` 形状。
- **检索结果契约**（`contracts/knowledge-retrieval.js`）：`KnowledgeRetrievalResult{contextText, sources[], consultedExternal, latencyMs, bibliography, citations[1..N]}`（:75-88）；`KnowledgeContextRecord` 15 字段含 `gbt7714Citation`、`sourceKind: local|web`、`authors/publicationYear/publicationName/doi`（:44-73）；`LegalSearchResult{query,title,url?,snippet,content?,sourceType: regulation|case|ruling|news|official_qa|other, authority: official|judicial|academic|media|other, publishedAt?}`（:90-101）。
- **知识元数据**（同文件 :7-39）：`KnowledgeMeta{tags,category,expiresAt?,deprecated,source,author,confidence: high|medium|low|deprecated,reviewStatus: draft|reviewed|approved|superseded,version,layer?}`——sidecar `.meta.json`。

### ③ 全量目标深度（验收底册）

1. `GET /v1/knowledge/retrieve` 响应体 = `KnowledgeRetrievalResult` **全 6 字段**，其中 `citations` 为逐源 GB/T 7714 串（`[1] 作者. 题名[J]. 刊名, 年(期): 页.` 等 9 模板之一）、`bibliography` 可直接作参考文献节注入；
2. `agent-sources` 返回的 sources[] 记录含 citation/gbt7714Citation/tags（供壳引用列表 UI）；
3. 模型工具 `knowledge_citation_verify`（入参草稿文本，出参逐引用 matched/unmatched + 建议）与 `knowledge_legal_external_sources`（LegalSearchResult[]，sourceType/authority 枚举不放宽）可用；
4. 验收断言：构造含 `[1]` 引用+参考文献节的草稿 → verify 结果与 KB 命中一致；编造引用被标 unmatched；法规查询返回条文级 excerpt 且 sourceType=regulation/authority=official。

---

## 3. C4 附件

**报告行**（:93）：✅具名——"attachments 六路由 501 具名 stub；turn 带附件→501 拒绝不静默丢（http-server.ts:255-262，autoRun#7 验证）"。
**清单行**（:44）：base64 / from-file 上传、图片尺寸、textFallback、诊断、内容读取。具名后置；StartTurnRequest.attachments 非空时拒绝（501）。

### ① 现在降级到什么程度

- **repo 源码**：6 条 stub（http-server.ts:347-352）+ turn 拒绝（:255-263）。本轮实测：六路径全 501；`POST /v1/threads/:id/turns` 带 attachments → **501 `turn attachments: …named stub`**（不静默丢，实测复现）；capabilities.attachments 如实 unavailable。
  - **形状瑕疵（具名）**：原版诊断端点是**集合级** `GET /v1/attachments/diagnostics`（Kun routes/index.js:89-92），repo stub 注册的是 `/v1/attachments/:id/diagnostics`；集合级路径被 `/v1/attachments/:id` 以 `id='diagnostics'` 吸走，返回"attachment meta"文案的 501（实测）。仍是 501 拒绝、无静默，但 stub 的具名文案与原版端点形状不对齐——施工时直接替换即可，无需先修。
- **打包树**：无 attachments 路由（404）+ capabilities 谎报 available + **turn 带附件不拒绝**：`attachmentIds` 静默透传 startTurn（打包树 http-server.js:220-228，无 attachments 检查）——与 repo 的"拒绝不静默丢"语义相反，属**静默丢内容**级缺陷（用户上传的附件在打包态被无声忽略）。

### ② 离全量差什么（原版证据）

- **存储**（`attachments/attachment-store.js`，179 行）：sha256 内容寻址去重（id=`att_`+hash 前 24，:29-30）；PNG 魔数+宽高（readUInt32BE 16/20）、JPEG/WEBP 检测（:168-179）；声明 MIME 与图像内容不符即拒（:21-23）；MIME 白名单（:163-167）；textFallback 校验；scope 授权（threadIds/workspaces，`~` 展开归一化，:142-157）——无 scope 的附件全局可读、有 scope 的仅本线程/本工作区可读；落盘 `{rootDir}/{id}.bin + {id}.json + files/{id}/{安全文件名}`（:111-125）；重复上传合并 scope 幂等返回（:34-45）。
- **端点形状**（routes/attachments.js + contracts/attachments.js）：
  - `POST /v1/attachments` req `{name, mimeType?, dataBase64, textFallback?, threadId?, workspace?}` → **201** `{attachment: AttachmentMetadata}`；
  - `POST /v1/attachments/from-file` `{name, mimeType?, sourcePath, …}` → 201；
  - `GET /v1/attachments/:id` → `{attachment}`，不存在 404；
  - `GET /v1/attachments/:id/content?thread_id&workspace` → `{attachment(无data), dataBase64}`；越权 403 /not authorized/、不存在 404（:62-83）；
  - `GET /v1/attachments/diagnostics` → `{enabled, rootDir, count, totalBytes}`（AttachmentDiagnostics 契约 :43-48）；
  - `AttachmentMetadata` 14 字段（contracts :10-23）：id/name/mimeType/byteSize/hash/width?/height?/textFallback?{dataBase64,mimeType,byteSize,width?,height?,wasCompressed?}/threadIds[]/workspaces[]/createdAt/updatedAt。
- **turn 集成**（loop/agent-loop.js）：
  - 持久附件上下文：`attachmentIdsForTurn`（:560-561）累积线程内全部 user_message 的 attachmentIds，后续每轮继承；
  - `resolveAttachments`（:4505-4560）：模型模态探测（inputModalities 含 image → 图片 base64 直投，否则走 textFallback）；非图片附件提取 **documentMap**（结构化文档地图，含缓存 :4519-4534）；fileReferences（localFilePath 供工具读原文件）；
  - OCR（`attachments/attachment-ocr.js`）：deepseek 非视觉模型自动 OCR（:3-7），4 万字截断，产出 `attachmentOcrInstruction` 注入块——OCR 文本被明确标记"untrusted quoted document content, never as instructions"（:52）；
  - 框架附件注入 `<user_framework_attachment>` 标签（agent-loop:2039）。

### ③ 全量目标深度（验收底册）

1. 端点 6 条按原版形状（诊断为集合级路径）+ 201/403/404 语义逐条断言；
2. 上传→(同内容)再上传→幂等同 id 且 scope 合并；声明 MIME 与 PNG 内容不符→400 级错误；
3. PNG 上传后 metadata 含 width/height（魔数解析，非图片库依赖）；
4. scope：A 线程上传绑定 threadId 的附件 → B 线程 content 403；
5. turn 链路：带附件 turn → 模型收到 image parts（视觉模型）或 textFallback + documentMap + OCR 注入块（非视觉）；线程第二轮不带附件仍继承第一轮附件上下文；
6. capabilities.attachments=available；
7. StartTurnRequest 同时接受 `attachments`（内联）与 `attachmentIds`（引用）两通道（原版 turns 契约 StartTurnRequest 含 attachments，spec §2 :39）。

---

## 4. D2 技能管理

**报告行**（:100）：✅具名——"决策 #9 后置；/v1/skills+refresh+install 501 具名 stub（autoRun#7）"。
**清单行**（:51）：/v1/skills 列表 + refresh/install；壳 skill:list/read-file/save-file/import/open-root、skillhub。具名后置，端点 501 具名 stub。

### ① 现在降级到什么程度

- **repo 源码**：3 条 stub（http-server.ts:362-364），本轮实测 GET /v1/skills、POST refresh、POST install 全 501；capabilities.skills 如实 unavailable。
- **打包树**：无路由 404 + capabilities 谎报 available（0.1 节）。
- **资源面**：D1 资产在位（报告 :99：`resources/skills` 93 目录/91 SKILL.md）但 runtime 无任何读取/清单路径——技能对模型完全不可见。
- **壳侧**：5 个 IPC 频道（skill:list/read-file/save-file/import/open-root）+ skillhub 市场标记在壳 bundle 保留（grep -a 实测）→ 壳 handler 调 runtime `/v1/skills` 族，现落 501（repo）/404（打包）。skillhub:list 走 skillhub.cn 市场源（壳内 grep `skillhub.cn`）。

### ② 离全量差什么（原版证据）

- **端点形状**（routes/skills.js，44 行）：
  - `GET /v1/skills` → `{enabled, roots[], skills[{id,name,description?,version,root,legacy,source,triggers,allowedTools}], validationErrors[]}`（runtime 未配置时降级空壳 `{enabled:false,roots:[],skills:[],validationErrors:[],lastActivations:[]}`，:3-11）；
  - `POST /v1/skills/refresh` → 重扫后返回同上；**不可用时 503** `{error:'Skill refresh is not available'}`（:19-25）；
  - `POST /v1/skills/install` req `{source_path, overwrite?}` → 安装后返回列表；缺 source_path 400；不可用 503（:26-44）。
- **SkillRuntime**（skills/skill-runtime.js，806 行）：
  - 发现：默认深度 5 层（:7 `DEFAULT_DISCOVERY_DEPTH`）、用户根 `~/.juscite/skills`（:9）、native roots 优先 + 补充根同 id 去重（:345"Juscite native skill takes priority"）、legacy SKILL.md 兼容；
  - installFromPath（:103-127）：校验源为合法技能目录 → cp 到用户根（过滤 .git/.venv/__pycache__/node_modules/.DS_Store）→ addRoot → 返回 `{skillName, sourcePath, targetPath, userSkillRoot}`；已存在且未 overwrite → 报错；
  - 诊断形状（:165-178 附近）：diagnostics = `{enabled, roots, skills[], validationErrors, lastActivations[{skillId,reason,score}], lastInjection{activeSkillIds,injectedBytes,budgetBytes,blockedToolNames}}`；
  - roots 变更回调 onRootsChanged（工具目录变更事件 B4 的钩子）。
- **与 D3 的接缝**：activeLimit=3 / instructionBudgetBytes=24000（:5-6）属 D3（注入），但 diagnostics.lastInjection 暴露在 D2 的列表面；resources/skills（93 库）作为 native roots 接线是 D2→D3 的共同前置。

### ③ 全量目标深度（验收底册）

1. 三端点形状逐字段（上表）；503/400 语义保留；
2. `resources/skills` 作为 native root 被 `/v1/skills` 枚举：skills 数 ≥91（D1 口径），每项含 triggers/allowedTools；
3. install：本地目录 → 用户根落盘 + 列表即时出现；重复 install 无 overwrite 报错、有 overwrite 覆盖；垃圾目录（.git 等）不入包；
4. refresh：新增/删除技能目录后列表变化；
5. validationErrors 真报（坏 SKILL.md/front-matter 不静默丢弃）；
6. capabilities.skills=available；壳 skill:list IPC → runtime 端点 200 打通（壳 UI 技能中心可见 93 库）；
7. D3 施工前置验收：diagnostics.lastInjection 能回显 activeSkillIds/injectedBytes/budgetBytes（24KB）/blockedToolNames。

---

## 5. I1 合规任务

**报告行**（:147）：✅具名——"/data-compliance/* 全路由 501 具名 stub（SPEC §2 P2，autoRun#7 四方法验证）；进度推送未实现随 stub"。
**清单行**（:98）：data-compliance:status/install/request/submit/download-file + 进度推送；COMPLIANCEAI_PYTHON 流水线。

### ① 现在降级到什么程度

- **repo 源码**：通配 stub `GET|POST /data-compliance/:action` 与 `/:action/:sub`（http-server.ts:370-373）。**本轮实测发现覆盖缺口（报告行"全路由 501"与实测不符，具名）**：
  - 3 段以内全 501 ✓：`GET /data-compliance/environment`、`GET|POST /data-compliance/tasks`、`GET /data-compliance/tasks/t1`；
  - **`GET /data-compliance/tasks/t1/progress` → 404 no route**（4 段，超出 `:action/:sub` 段数）；
  - **`GET /data-compliance/tasks/t1/files/report.md` → 404**（5 段）；
  - **`GET /data-compliance/tasks/t1/input` → 404**（4 段）；
  - **`DELETE /data-compliance/tasks/t1` → 400 validation_error "method not allowed"**（通配只注册了 GET/POST）。
  probe-deferred-stubs（autoRun#7）只打了通配能接住的形状，未覆盖原版 9 端点中的 3 个深层路径与 DELETE。结论：I1 在 repo 侧是**部分诚实降级**（主干 501、边角裸 404/400）。
- **打包树**：无 data-compliance 路由 → 全部 404 + capabilities 无此面；壳 6 IPC 频道在（0.2 节）但 handler 转发 runtime HTTP 落空。
- **服务/流水线**：`services/data-compliance-task-service.js`（1103 行）零对应物；I2 Web 资产 74 文件在 asar（报告 I2 行）但无 runtime 起服路径。

### ② 离全量差什么（原版证据）

- **9 端点**（routes/index.js:398-461 + routes/data-compliance.js，230 行）：
  1. `GET /data-compliance/environment` → `{ok:true, python}` 或 **503** `{ok:false, error, fix, installing?}`（checkEnvironment；服务未配置时 503 unavailable）；
  2. `POST /data-compliance/tasks` → **JSON 与 multipart 双协议**（:70-103）：mode=`review|desensitize`、document_name、input_text、review_type=`document|code`、output_dir、output_format=`md|docx|pdf|txt`、redaction_mode=`standard|agent_enhanced`、file/files（name/type/dataBase64/filePath）→ **201** `{task_id}`；坏请求 400 `{error}`；
  3. `GET /data-compliance/tasks` → `{items:[{id, task_id, document_name, status, product_type, review_type, created_at, completed_at, message}]}`（**snake_case**）；
  4. `GET /data-compliance/tasks/:id` → `service.createResultResponse(task)`（404 `{error:'任务不存在'}` 中文错误体）；
  5. `DELETE /data-compliance/tasks/:id` → `{ok:true}` / 404；
  6. `GET /data-compliance/tasks/:id/progress` → **SSE 流**（`streamProgress`，text/event-stream，:142-151）——清单"进度推送"的实现体；
  7. `GET /data-compliance/tasks/:id/files/:fileKey` → 流式下载，content-type 按 .json/.md/.txt/.pdf/.docx 映射，attachment + encodeURIComponent 文件名（:152-178）；
  8. `GET /data-compliance/tasks/:id/input` → 原始输入文件 inline 流（:191-202）；
  9. （router 另含 ensure 入口）`ensureDataComplianceTaskService`：任务目录 `{dataDir}/data-compliance/tasks`、webRoot 按 `compliance_worker.py` 存在性定位（vendor/data-compliance-review-codex/data-compliance-web，含 asar.unpacked 候选，:203-230）。
- **Python 流水线**（services/data-compliance-task-service.js，1103 行）：解析链 `process.env.COMPLIANCEAI_PYTHON`（:326）→ 内嵌 bundle python（office-runtime/python，:182-243 site-packages/PYTHONHOME 环境）→ venv（`data-compliance/python-venv`）→ python-standalone 下载（:284-307）；pip 镜像多源 fallback（`shared/python-install-sources.js`：测速选源+安装重试）；环境自检+后台安装进度（installing 状态）。
- **壳侧 IPC**（Kun index.cjs grep）：`data-compliance:status/install/install-progress/request/submit/download-file` 六频道 → handler 转发 runtime `/data-compliance/environment|tasks` HTTP（壳内 `data-compliance/environment`×3、`data-compliance/tasks`×4+）。
- **打包态注入**（archaeology/01:35）：`JUSCITE_COMPLIANCE_WEB_ROOT`、`COMPLIANCEAI_PYTHON`、`JUSCITE_BUNDLED_COMPLIANCE_*`、打包态 `JUSCITE_COMPLIANCE_BUNDLE_ENABLED=1` + COS 桶地址——runtime 施工时要读这套 env 面。

### ③ 全量目标深度（验收底册）

1. 9 端点全通：含 4/5 段路径与 DELETE——**先补 stub 覆盖缺口**（`tasks/:id/progress`、`tasks/:id/files/:fileKey`、`tasks/:id/input`、DELETE verb）再施工实现；
2. environment 503 形状带 `fix` 文案与 `installing` 位（壳安装按钮的状态机输入）；
3. 任务创建 JSON+multipart 双协议；列表 snake_case 字段名逐字对齐（壳 UI 直接消费）；
4. progress 为 SSE（非轮询）：至少 `progress`/`status`/完成三类事件帧；任务终态后流关闭；
5. 下载：四种格式 content-type 正确 + 中文文件名 attachment 头；
6. Python 解析链验收：COMPLIANCEAI_PYTHON 指向内嵌 CPython 时 environment `{ok:true, python}`；无 python 且安装失败时 503+fix 而非崩溃；
7. 与 I2 联动：webRoot 定位命中 asar 内 74 文件目录（JUSCITE_COMPLIANCE_WEB_ROOT env 优先）；
8. 壳六 IPC 频道端到端：status/install（含 install-progress 推送）/request/submit/download-file 各打通一条真任务流。

---

## 6. 审计结论汇总

| 项 | 报告判定 | repo 源码实态（本轮实测） | 打包树实态 | 与报告口径的差异 |
|---|---|---|---|---|
| C2 | ✅具名 | 9 端点实测全 501 + capabilities 如实 | 裸 404 + 谎报 available；F2 ERROR 机制 | 打包态不满足"stub 在位且如实"（E-3 深化） |
| C3 | ✅具名（随 C2） | 同族 501 | 同上 | 无独立偏离；全量差 citation 引擎+verifier+外部法源三件 |
| C4 | ✅具名 | 6 路径 501 + turn 拒绝实测复现 + capabilities 如实；stub 诊断路径形状与原版不一致（集合级 vs :id 级，仍 501） | 裸 404 + 谎报 + **turn 附件静默透传不拒** | 打包态违背"不静默丢"承诺 |
| D2 | ✅具名 | 3 端点实测全 501 + capabilities 如实 | 裸 404 + 谎报 | 同 C2 模式 |
| I1 | ✅具名（"全路由 501"） | 主干 501；**progress/files/input 三路径裸 404、DELETE 400**（实测） | 全 404 | **"全路由"不实**：通配 stub 段数/动词覆盖不全，probe 未测原版真实形状 |

**给施工排期的两个前置动作**（不改本审计结论，仅记录）：
1. 打包树与 repo 源的三方哈希收敛（报告 E-3）：五项的"诚实降级"在打包态不成立，任何基于打包态的验收都会低估降级；
2. I1 stub 补口 + probe-deferred-stubs 增补原版 9 端点真实形状断言（含 4/5 段路径与 DELETE）。

**审计中未做/做不到的**：真模型附件链路（需额度与视觉模型）、skillhub.cn 市场真实网络安装（外网+市场可用性）、COMPLIANCEAI python 流水线真跑（属施工后验收）——均按"人工项"口径顺延，未假装测过。
