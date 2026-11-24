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
| 批2（本批） | 挂载骨架（模块 id `juscite.bridge.juscite-knowledge`，inject=['tools']，apply 空体）+ ks/ vendor + LICENSE/NOTICES/PROVENANCE | ✅ 本包 |
| 批3 | KS 子进程 spawn/探活/退役 + knowledge_* 六工具（ctx.tools.register）+ 插件行 config→LLM env | 未施工 |
| 批4 | 政策面 + EXACT-NAME 收口（模型真实调用） | 未施工 |
| 批5 | 孤儿语料迁移（knowledge_migrate） | 未施工 |
| 批6 | 壳 UI client 半（`exports["./client"]`） | 未施工 |

## LLM 绑定（U5 决议，业主 2026-11-24）

KS 的 LLM 供给 = `LLM_MODE=custom`，**沿用用户在壳设置自填的既有 LLM 配置**
（provider/baseURL/key 同源），经插件行 config 注入 KS 子进程环境——本包内
**零凭据、零新凭据面**（真安全边界 4：凭据不进 Git）。批3 接线。

## KS 不挂载面（装而不用，具名记账）

- code-graph 引擎：面向 git 代码仓库，法律文书零价值；`@colbymchenry/*` 平台
  二进制**不 vendor**，运行期初始化该 face 时具名失败（KS 自带报错）。
- auto-sync：KS 侧 config 默认关（批2 烟测实证 `disabled by config`）。
- telemetry（Langfuse/ClickHouse/OpenTelemetry 出口）：默认关，无 key 即 no-op。
- Swagger `/docs`：openapi.yaml 不随包，KS 具名 warn 降级（文档 face，非功能）。

## 数据与端口

- KS 数据目录（批3 注入）：`<dataDir>/dsh-plugins/knowledge/data/`（KS env
  KNOWLEDGE_DATA_DIR / KNOWLEDGE_DB_PATH；自持目录，卸载不删数据）。
- 端口：插件行 config 可覆盖（批3；默认落 8424 段，宿主 fetch 回环豁免 M21
  出站闸，airplane-gate.ts:48）。
