# @juscite/dsh-knowledge（#121 批2：插件包骨架 + KS vendor）

知识库能力回归的 DSH 插件承载包：以**宿主半插件 + 托管上游 KS 子进程（sidecar）**
形态承接 TencentCloud/TencentDB-Agent-Memory 的 **MemoryKnowledge（KS）**——LLM
两阶段蒸馏 wiki + SQLite FTS5 BM25 全文 + jieba 中文分词 + graphology 图多跳检索。
研究底稿与施工序列：`docs/internal/KNOWLEDGE-PLUGIN-STUDY-20261124.md`（本地账本）；
出处与具名偏差：`plugins/dsh-engine/PROVENANCE.md` knowledge 节。

## 来源与钉版

- 上游：`github.com/TencentCloud/TencentDB-Agent-Memory` @ `083c64b11a6748b49278c15f3f0dc77dfd5a99fa`（CHANGELOG 2.0.4，2026-11-18）
- 许可：**MIT**（`LICENSE` 随包保留全 vfs 原文；义务=本包 LICENSE + `packaging/THIRD-PARTY-NOTICES.md` §5 + PROVENANCE 钉版记录）
- vendor 面：`ks/` = tsdown 打包 dist（纯 JS 依赖全打包）+ 外置件闭包
  node_modules（原生件 better-sqlite3/@node-rs/jieba + 打包伤运件 otel 链/
  officeparser/pdfjs-dist/tesseract + @hono/node-server）+ `win-start.mjs`
  Windows 直启垫片。构建偏差（仅原生/伤运件外置、better-sqlite3 pin ^13.2.0、
  prebuilds 留 win32）逐条具名在 PROVENANCE。

## 批次状态

| 批 | 面 | 状态 |
|---|---|---|
| 批2 | 挂载骨架（模块 id `juscite.bridge.juscite-knowledge`，inject=['tools']，apply 空体）+ ks/ vendor + LICENSE/NOTICES/PROVENANCE | ✅ |
| 批3（本批） | KS 子进程 spawn/探活/退役（`ks-host.mjs` + `ks/win-start.mjs` 垫片扩展）+ knowledge_* 六工具（`tools.mjs`，ctx.tools.register→EXACT-NAME→I-3 全既有链）+ 行 config→LLM env（U5）+ vendor Windows 路径修正三处 | ✅ 本批（探针 probes/probe-b11-knowledge-plugin.mjs 18/18） |
| 批4 | 政策面 + EXACT-NAME 收口（模型真实调用） | ✅（探针 `probes/probe-b12-knowledge-model-wire.mjs` 14/14；本行状态批6 补正——原表漏更） |
| 批5 | 孤儿语料迁移（knowledge_migrate 工具核已在批3，孤语发现/幂等对账本批接） | ✅ 本批（`migrate.mjs`：孤语发现/台账幂等/逐件回执；真迁移 `probes/probe-b13-migrate-real.mjs` @cat:一次性——旧库 `<userData>/knowledge/`（1 文件+1 伴生）已迁入生产 KS（wiki juscite-kb ready），对账清单 1/1 零静默丢、search 命中语料关键词「蓝鲸协议甲」、幂等重跑 skipped=total；合成机检门 `probes/probe-b13-knowledge-migrate.mjs` 16/16 ×2；LLM=合成内容派生 stub（U5 真凭据→行 config=批6），源目录只读 sha256 对账未动） |
| 批6 | 壳 UI client 半（`exports["./client"]`）+ 壳设置→行 config 生产接线 | ✅ 本批（client 半：`client/knowledge-client.js` 壳侧栏 sidebar.pages keyed 页「知识库」——库面=上传[≤10/批+蒸馏轮询]/检索/页详情+原文跳转，问答=RAG prompt+侧会话 relation:'side' 复用+[来源 N] 芯片/链接→`raw/read` 原文；后端通道=本批 `client-api.mjs` 六条 G2 路由 `/api/juscite-knowledge/*`（同 KsHost 实例 1:1 代理，零路由表回归，ks-host.mjs 头注钉定姿势）；KS 解释器覆盖点 `JUSCITE_KS_NODE`（缺省 process.execPath 不变）；探针 `probes/probe-b14-knowledge-client.mjs` 四相[R 出线面/P plugin-api 全链含三负向/S 真壳 CDP 装载→上传→蒸馏→检索→问答→跳原文+4.5s 页体恒等/U 卸载无死入口] ×2 轮 ALL PASS 38/38+回归 b11 18/18、b12 14/14、b13 16/16）。**壳设置→行 config 真凭据生产接线不在本批**：批6 票面只钉壳 UI client 半且壳侧零施工红线，真凭据写面留收口轮/业主拍板。具名边界=仅收文本类文件、上传平铺文件名、模型名取壳设置 `agents.juscite.model`、AI 对话检索空窗重试≤3 次×3s[KS ready 后索引可见性有秒级滞后] |

## LLM 绑定（U5 决议，业主 2026-11-24；批3 已接线）

KS 的 LLM 供给 = `LLM_MODE=custom`，**沿用用户在壳设置自填的既有 LLM 配置**
（provider/baseURL/key 同源），经插件行 config 注入 KS 子进程环境：

```json
{ "source": "knowledge", "config": { "llm": { "baseUrl": "…", "apiKey": "…", "model": "…", "protocol": "openai" } } }
```

本包内**零凭据、零新凭据面**（真安全边界 4：凭据不进 Git）。批3 以合成
OpenAI 兼容 stub 全链首验（蒸馏 ready 实证）；壳设置真实凭据→行 config 的
生产写面=批6/生产化范围。

托管子进程只继承必要 OS 环境，模型供给仅使用上述显式 `config.llm`。
父进程其他厂商密钥、遥测配置和 `NODE_OPTIONS` 不透传；上游 dotenv 的读取路径
固定为平台空设备，不读取相邻 `.env` 或父进程指定的 dotenv 文件。

## KS 不挂载面（装而不用，具名记账）

- code-graph 引擎：面向 git 代码仓库，法律文书零价值；`@colbymchenry/*` 平台
  二进制**不 vendor**，运行期初始化该 face 时具名失败（KS 自带报错）。
- auto-sync：KS 侧 config 默认关（批2 烟测实证 `disabled by config`）。
- telemetry（Langfuse/ClickHouse/OpenTelemetry 出口）：默认关，无 key 即 no-op。
- Swagger `/docs`：openapi.yaml 不随包，KS 具名 warn 降级（文档 face，非功能）。

## 数据与端口

- KS 数据目录：行 config `dataDir`（缺省 `<DSH_HOME|~/.dsh>/data/dsh-plugins/
  knowledge/data`，docs 包 DSH 数据根约定同款；KS env KNOWLEDGE_DATA_DIR /
  KNOWLEDGE_DB_PATH=目录内 knowledge.db；自持目录，卸载不删数据）。
- 端口：**缺省 0=OS 临时端口**（批3 具名偏差：桌面单机形态 KS 唯一消费者=本
  插件回环 fetch——M21 出站闸 loopback 豁免 airplane-gate.ts:48；固定端口只会
  带来双实例冲突[R1]与并行探针互踩；实际绑定端口经垫片 KS_READY_FILE 文件
  握手回传）。行 config `port` 可钉回固定值（如 8424）。
- 生命周期：apply 内 spawn hermes node（process.execPath）→ 就绪握手（ready
  文件+GET /health）→ 运行期探活 → 退役=ctx.effect disposer（宿主 disposeAll/
  挂载失败回滚统一消费）。KS 起不来=挂载失败具名回滚（单插件失败其余继续）。
- sidecar 不可达面：工具调用时探活，不可达抛具名 `knowledge_unreachable:*`
  （模型/壳可见 fail-closed，runtime 不倒）。
