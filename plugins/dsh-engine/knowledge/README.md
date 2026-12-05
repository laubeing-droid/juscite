# 知识库

`@juscite/dsh-knowledge` 将上传的文本整理为可检索的知识页，并让问答保留返回知识页和原始材料的路径。

分散的材料容易只留下模型摘要而找不到出处。本包同时保存原始文本与整理后的页面：检索结果用于定位材料，引用仍需回到原文核对。

## 从正常界面开始

在 Juscite 应用菜单打开 **知识库**：

1. 在“库面”分批上传 Markdown、TXT 等文本文件，等待整理任务完成。
2. 检索关键词，打开命中的知识页，再查看对应原始材料。
3. 在“问答”中提出问题，结合来源标记检查回答；没有检索结果时先检查任务状态和材料内容。

知识整理需要已配置且受支持的模型。模型设置与日常操作见[用户指南](../../../docs/user-guide.md)。本包页面见 [knowledge-client.js](client/knowledge-client.js)。

## 工作方式

本包托管一份本地知识服务，模型工具与界面 API 共用同一个服务实例。上传先保存原始文件，再排入异步整理；`ready` 表示这次整理任务结束，不表示摘要、引用或回答已经获得专业核验。

检索结合本地全文索引、中文分词和知识页关联。已有知识页的读取与检索可以独立于新材料整理使用；模型未配置时，不应把整理失败当作空库。

知识服务的来源、构建调整和许可记录见 [PROVENANCE](../PROVENANCE.md) 与随包 [LICENSE](LICENSE)。本包没有提供代码仓库图分析、自动外部资料同步或遥测账户配置入口。

## 模型与配置

正常桌面从现有模型设置向本包注入配置，不需要再填写一套模型密钥。主对话的 `chat_completions` 和 `messages` 协议分别映射到知识服务的 OpenAI 兼容与 Anthropic 通道；主对话使用 `responses` 时，知识整理会明确提示该协议未接入。

开发装配的插件行配置由 [normalizeKsConfig](ks-host.mjs) 解释：

| 字段 | 含义 |
|---|---|
| `dataDir` | 知识资料目录 |
| `dbPath` | 知识索引数据库；默认位于资料目录内 |
| `port` | 本地服务端口；默认由系统分配 |
| `logLevel` | 服务日志等级 |
| `llm.baseUrl`、`llm.apiKey`、`llm.model` | 显式模型供给；凭据只用于运行配置 |
| `llm.protocol` | `openai` 或 `anthropic` |

默认资料目录由 `DSH_HOME` 下的本包目录确定，数据库为其中的 `knowledge.db`。服务使用当前运行时的 Node；`JUSCITE_KS_NODE` 是已存在的解释器覆盖点。不要把个人路径或密钥提交到插件清单或仓库。

托管进程只继承必要系统变量和显式模型配置，不继承父进程其他供应商密钥、`NODE_OPTIONS` 或相邻 dotenv 配置。退出时由本包关闭自有服务，卸载不会删除知识资料。

## 开发集成

模型工具：`knowledge_ingest`、`knowledge_search`、`knowledge_read_page`、`knowledge_list_pages`、`knowledge_status`、`knowledge_migrate`。参数和返回形状见 [tools.mjs](tools.mjs)。旧资料迁入需要检查逐件回执，不能仅凭任务结束推定全部材料可检索。

界面通过宿主同源桥调用以下 `/api/juscite-knowledge` 下的 POST 接口：

| 接口 | 输入与用途 |
|---|---|
| `/upload` | `files` 中的文件名、文本内容及编码，另可带 `wiki_id`；保存并触发异步整理 |
| `/search` | 查询知识页并返回匹配来源 |
| `/pages/list`、`/pages/read` | 列出知识页、按引用读取正文 |
| `/raw/read` | 读取已有原始材料 |
| `/status` | 检查知识服务与整理状态 |

具体限额、字段和具名错误以 [client-api.mjs](client-api.mjs) 为准；正常界面不直连知识服务端口。

## 失败与限制

- `knowledge_unreachable` 表示本地服务不可用，应先检查插件状态及启动日志；不能据此返回“无检索结果”。
- 上传界面接收文本类文件，不能把扫描图片或复杂 Office 版面当作已经完成 OCR 的文本。
- 检索、整理和回答均不证明材料真实、法律适用正确或引用完整；保留来源并人工核对。
- 既有页面的索引可见性与任务状态分开，任务完成后仍应实际检索核对。

维护入口为 [ks-host.mjs](ks-host.mjs) 和 [index.js](index.js)。相应行为由[生命周期探针](../../../probes/probe-b11-knowledge-plugin.mjs)、[模型调用探针](../../../probes/probe-b12-knowledge-model-wire.mjs)和[界面探针](../../../probes/probe-b14-knowledge-client.mjs)分别验证；历史单轮结果不作为当前质量承诺。
