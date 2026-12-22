# WeKnora（腾讯开源 RAG 知识框架）核实记录

> 所有条目**取自仓库文档/源码**（`github.com/Tencent/WeKnora` 的 `README_CN.md`、`.env.example`、
> `.env.lite.example`、`docs/QA.md`、`docs/LITE.md`、`docs/KnowledgeGraph.md`、`docs/CHUNKING.md`、
> `docs/BUILTIN_MODELS.md`、`docs/api/*.md`、`Makefile`）。**不要凭记忆写这里的命令**；版本升级后
> 以实例自带的 Swagger（`/swagger/index.html`）为准。

## 0. 自己取证的正确姿势（重要）

`raw.githubusercontent.com` 在国内常被限速/阻断（实测 curl 会一直挂到超时）。改用 GitHub API：

```bash
# 取单个文件原文
curl -sL --max-time 60 -H "Accept: application/vnd.github.raw" \
  "https://api.github.com/repos/Tencent/WeKnora/contents/docs/api/faq.md" -o api_faq.md
# 列目录（返回 JSON，用 python 过滤 type/name/size）
curl -sL "https://api.github.com/repos/Tencent/WeKnora/contents/docs" | python -c \
  "import sys,json;[print(x['type'],x['name'],x.get('size')) for x in json.load(sys.stdin)]"
```

未认证限流约 60 次/小时 —— 先列目录挑文件，再逐个取，别盲抓整个仓库。

## 1. 部署

标准版（Docker Compose，本类任务首选）：

```bash
git clone https://github.com/Tencent/WeKnora.git && cd WeKnora
cp .env.example .env
# JWT_SECRET / SYSTEM_AES_KEY / SYSTEM_SIGNING_KEY 必须填 64 位十六进制随机值，留空会出问题
for k in JWT_SECRET SYSTEM_AES_KEY SYSTEM_SIGNING_KEY; do echo "$k=$(openssl rand -hex 32)"; done
docker compose pull && docker compose up -d
```

| 项 | 值 |
|---|---|
| Web UI | `:80`（`FRONTEND_PORT` 可改；冲突就改这里） |
| 后端 API | `:8080`，前缀 `/api/v1` |
| Swagger | `:8080/swagger/index.html`（**仅 `GIN_MODE != release` 时挂载**） |
| 升级 | `docker compose pull` **之后**再 `up -d`（只 `up -d` 会复用旧镜像） |

Profile 叠加：`--profile full | neo4j | minio | langfuse`（面向检索的核心部署不需要）。
Lite 版：单二进制 + SQLite + 内存队列，`make build-lite` / `run-lite` / `package-lite`（**需要 Go 工具链**），
配置项见 `.env.lite.example`（`DB_DRIVER=sqlite`、`STORAGE_TYPE=local`、`OLLAMA_BASE_URL`…），
解析引擎只有 Simple。

## 2. 模型配置

`.env` 初始化变量（`docs/QA.md` 第 3 节）：

```ini
INIT_LLM_MODEL_NAME= / INIT_LLM_MODEL_BASE_URL= / INIT_LLM_MODEL_API_KEY=
INIT_EMBEDDING_MODEL_NAME= / INIT_EMBEDDING_MODEL_ID= / INIT_EMBEDDING_MODEL_DIMENSION=
INIT_EMBEDDING_MODEL_BASE_URL= / INIT_EMBEDDING_MODEL_API_KEY=
INIT_RERANK_MODEL_NAME= / INIT_RERANK_MODEL_BASE_URL= / INIT_RERANK_MODEL_API_KEY=
```

也可以在 Web UI「模型管理」里配；或按 `docs/BUILTIN_MODELS.md` 用 YAML / SQL 注册**内置模型**
（字段 `type: KnowledgeQA | Embedding | Rerank | VLLM | ASR`，`embedding_parameters.dimension`）。
provider 白名单含 `deepseek`、`siliconflow`、`openai`、`ollama`、`zhipu`、`hunyuan`、`gemini`、`jina`、
`openrouter`、`litellm` 等 20 余家。

## 3. 知识库

`type` 只有两种：`document`（默认）与 `faq`。

```
POST /knowledge-bases          # 创建：name/description/type/chunking_config/embedding_model_id/is_temporary
PUT  /knowledge-bases/:id      # 更新：config{chunking_config, image_processing_config, faq_config,
                               #              wiki_config, indexing_strategy}
POST /knowledge-bases/:id/hybrid-search   # 混合检索（向量+关键词）
POST /knowledge-bases/copy | /:id/duplicate
```

`chunking_config` 关键项：`chunk_size`、`chunk_overlap`、`strategy`（`auto` 会在 heuristic/语义间自适应）、
`separators`（默认 `["\n\n","\n","。","！","？","；",";"]`）、`token_limit`、父子分块与 `enable_multimodal`。
**面向中文卷宗文档**建议 `chunk_size=512 / overlap=80`。

## 4. 知识（文档）导入

```
POST /knowledge-bases/:id/knowledge/file      # multipart：file / enable_multimodel / tag_id / metadata
POST /knowledge-bases/:id/knowledge/url       # 网页或文件下载
POST /knowledge-bases/:id/knowledge/manual    # 手工 Markdown
GET  /knowledge/:id                           # 查 parse_status
```

`parse_status`：`pending | processing | finalizing | completed | failed | cancelled`
（`finalizing` = 主解析已完成、仍在跑摘要/问题生成等，**要等到 `completed`**）。
文件大小受 `MAX_FILE_SIZE_MB` 限制。支持 PDF / Word / 图片 / Excel / XMind 等十余种格式。

**重传同名文件的行为（实测）**：上传是**新增**，不会覆盖（两条并存、`file_hash` 不同）；
且**条目仍在 `processing` / `finalizing` 时重传同名会返回 `409 Conflict`**（服务端视该知识为"处理中"）——
先等 `completed` 再传，单文件测试与批量同步之间要拉开时间间隔，遇到 409 就单独重传该文件补齐。

## 5. FAQ 库

```
GET    /knowledge-bases/:id/faq/entries                 # 列表（分页/标签/搜索）
POST   /knowledge-bases/:id/faq/entries                 # 批量 Upsert（异步）→ task_id
POST   /knowledge-bases/:id/faq/entry                   # 同步单条（即时查重）
PUT    /knowledge-bases/:id/faq/entries/:entry_id        # :entry_id 是 seq_id（整数）
POST   /knowledge-bases/:id/faq/search                  # 混合搜索
GET    /knowledge-bases/:id/faq/entries/export           # 导出 CSV（UTF-8 带 BOM）
GET    /faq/import/progress/:task_id                    # 导入进度（公共，不属知识库分组）
```

批量 Upsert 请求体：`{"mode":"append|replace","entries":[...],"dry_run":true|false,"task_id":"…"}`。
**`replace` 会清空已有条目**；`dry_run=true` 只做格式/批内重复/与库内重复/内容安全校验。

`FAQEntryPayload`：`standard_question`(必填) / `similar_questions[]` / `negative_questions[]` /
`answers[]` / `answer_strategy`(`all`|`random`) / `tag_id` / `tag_name`(按名匹配标签) / `is_enabled` / `is_recommended`。
条目详情还会返回 `index_mode`（如 `hybrid`）与 `chunk_type: faq`。

> 实测：我们自产的 FAQ JSONL（`standard_question/answers/similar_questions/negative_questions/tag_name`）
> **字段名与之完全一致**，导入无需转换；导入前补 `answer_strategy:"all"`、`is_enabled:true` 即可。

## 6. 检索接口

```
POST /knowledge-bases/:id/hybrid-search
     {"query_text":"…","vector_threshold":0.5,"keyword_threshold":…,"match_count":10,
      "disable_keywords_match":false,"disable_vector_match":false,
      "knowledge_ids":[…],"tag_ids":[…],"only_recommended":false,"knowledge_base_ids":[…]}
POST /knowledge-bases/:id/faq/search
     {"query_text":"…","vector_threshold":0.5,"match_count":10,
      "first_priority_tag_ids":[…],"second_priority_tag_ids":[…],"only_recommended":false}
```

`knowledge_base_ids` 支持**跨库召回**（前提：各库共用同一 embedding 模型）——文档库 + FAQ 库可同时挂载。
`?resource_urls=public` 可让响应直接返回可加载的 http(s) 链接（否则是 `resource://<handle>`，需再走鉴权代理取）。

## 7. 认证

基础路径 `/api/v1`；header `X-API-Key: <key>`（建议同时带 `X-Request-ID`）。
**部分实例（含内网部署）不返回 api_key**，此时用登录接口拿 JWT：
`Authorization: Bearer <token>`。脚本应同时支持两条路：`WEKNORA_API_KEY` 或 `WEKNORA_TOKEN`。

响应包裹：普通接口 `{"data":…,"success":true}`；**FAQ 列表是嵌套分页**
`{"data":{"total":N,"page":1,"page_size":X,"data":[…]}}` —— 见 SKILL.md 的计数踩坑条。

## 8. UI 选项含义（用户会拿截图来问）

| 位置 | 选项 | 含义与选择 |
|---|---|---|
| 索引策略 | **RAG 检索** | 分块+向量化+关键词索引 → 混合检索。**必须勾** |
| 索引策略 | **Wiki 知识库**（NEW） | 由 LLM 逐文档抽取实体、生成互链 Markdown 页面（另有 `wiki_config`）。改变知识**呈现形态**，不提升召回；额外异步耗时与 token。面向精确检索**先不勾** |
| FAQ 设置 | 索引方式 | 「仅标准问/相似问」= 精度优先；「标准问 + 答案」= 召回优先（答案里高频重复的术语会互相召回，噪声大） |
| FAQ 设置 | 问题索引方式 | 「分别索引」= 标准问与每条相似问独立向量，命中更准；「合并索引」省存储。**问题文本只有几百条时一律选「分别索引」** |
| 知识图谱 | 开启实体/关系抽取 | **单独开关**，且依赖 Neo4j：`NEO4J_ENABLE=true` + `--profile neo4j`，图谱在 `:7474` 查看 |
| 解析引擎 | Simple / 高精度 / OCR | Markdown 语料用 Simple 即可；扫描件才需要 OCR/Cloud |

## 9. 空间（tenant / workspace）与控制台设置

「空间」是**数据隔离 + 权限 + 配额**的单位（API 里叫 `tenant`），**不是文件夹**。一个实例可有多个空间；
知识库、模型配置、成员、API Key、存储配额、审计日志都挂在空间下。登录响应的 `tenant.id` 就是它，
`POST /auth/switch-tenant` 切换激活空间并换发 token。**实测印证**：FAQ 导入任务的 `task_id` 形如
`faq_import_<tenant_id>_<ts>_…`，可用来反查空间。

「设置」面板（用户会截图来问"空间设置是做什么的"）：

| 分组 | 项 | 作用 |
|---|---|---|
| 账户 | 常规设置 / 用户信息 / 我的记忆 / 沙箱密钥 | 个人偏好、跨会话长期记忆、技能沙箱凭据 |
| 空间 | 空间信息 / **成员管理** / 消息管理 / 长期记忆 | 成员管理即 RBAC：文档为四级角色 `Owner / Admin / Contributor / Viewer` + 按 KB 归属 + 每空间审计日志（API 文档另把写权限写作 `editor`/`admin`，**以实例成员页为准**）；清空知识库内容仅**空间所有者**可做 |
| 空间信息页 | 空间 ID / 名称 / 描述 / 状态 / 创建时间 / **存储配额** / 已使用 / 使用率 | 默认配额 **10 GB**；实测 59 份文档 + 61 条 FAQ ≈ **5.99 MB（0.06%）** |
| 模型 | 模型管理 / Ollama / WeKnora Cloud | 集中配置对话·向量·Rerank，**知识库级别也能选模型**；Cloud 提供托管模型与文档解析 |
| 发布集成 | IM 集成 / 网页嵌入 / **API 集成** / Chrome 插件 / Claw Skill | API 集成 = API Key 与调试台；IM 集成可把知识库挂到企业微信 / 飞书 |
| 数据与扩展 | 向量数据库引擎 | 查看/切换向量存储；支持**每空间多实例存储后端**，不同知识库可绑不同实例并设默认 |

**配额换算要讲给用户听**：纯文本几乎无压力（59 份 ≈ 6 MB ⇒ 10 GB 约十万份同级文档）；
但**扫描件（1–5 MB/份）与音视频（1–3 GB/小时）会迅速吃满**——音视频留在原件层，只把转录稿入库。
**实务建议**：按客户 / 案件分空间（检索隔离 + 独立配额与审计），成员按最小权限给。
