# SOURCE.md — memory 插件随包资产来源登记（P15-W01，2026-12-10）

## upstream/MemOS（vendor 原件 + 固定适配）

- 来源仓库：开源记忆候选 MemOS（MemTensor/MemOS）`apps/memos-local-plugin`
- 来源 commit：`3a16e5fe3048a209f722806f4123fa2e533588fd`（固定钉版；升级=后续换包票）
- 原件位置：`补读源码/开源记忆候选/MemOS/完整原仓/apps/memos-local-plugin`（构建核验：
  同目录 `构建与原Core核验.json`，build exit=0 / production_ci 62 包 / 原 Core 十项合成检查通过）
- 拷贝口径：整体 vendor 保相对目录（700 文件，不带 node_modules/dist 构建产物），
  随后按施工单第三节点名做固定适配（逐文件改动清单见 `../PROVENANCE.md` memory 包节）；
  改动文件头部均带 `[juscite] 来源` 声明（义务第 2 条）。
- 许可：仓根 **Apache-2.0**（全文在本目录 `LICENSE.txt`；原子包无独立 LICENSE 文件）；
  子包 **MIT** 声明=原 package.json `license: MIT` 字段原样保留。两者条款照记，
  对外发布披露由业主掌握（packaging/THIRD-PARTY-NOTICES.md 由 gen-notices.mjs 生成，不手改）。
  不得把本目录文件或其改写标成其他宽许可（义务第 3 条）。
- vendor 内运行依赖：better-sqlite3 13.0.3 / @huggingface/transformers 4.2.0 / tsx / yaml /
  uuid / @sinclair/typebox / preact（全部随原 package-lock 锁定版本，装于
  upstream/MemOS/node_modules；插件清单不声明宿主闭集外依赖——挂载期 manifest 校验
  「declared dependency unavailable」实证，与 knowledge 插件同款不声明）。

## legacy/（主仓契约原文复制）

- 来源仓库：juscite-doc-worker-261205-v1.3.7（**无许可文件＝未授予复制权**，自有授权范围内使用）
- 原文件：`runtime/src/memory/contracts.ts` → `legacy/contracts.ts`（原文复制+来源声明头）
- 原文件：`runtime/src/memory/memory-policy.ts` → `legacy/memory-policy.ts`（原文复制+来源声明头）
- 改了什么：仅文件头来源声明；枚举/校验/敏感内容检查语义不变（保原三态与 0.8 阈值）。
  运行期经 Node 26 type stripping 直接 import（node v26.13.1 实测）。主仓只读未改。

## 本仓新写（非拷贝）

index.js / scopes.js / host-adapter.js / embedding-provider.js / legacy-memory.js /
notes.js / package.json / cordis.patch.yml（宿主半八件，见 ../PROVENANCE.md memory 包节）。

## P15-W03 经验审核与来源版本

- 继续使用上述同一 MemOS 钉版。仓根 Apache-2.0 正本保存在 `upstream/MemOS/LICENSE.txt`，子包清单的 MIT 声明原样保留，子包没有独立 LICENSE 或 NOTICE。
- `core/memory/l2/l2.ts`、`core/memory/l3/l3.ts` 与 `core/skill/skill.ts` 在派生写入前复核来源。共享的复核逻辑在同库 `core/storage/repos/kv.ts`，`core/pipeline/memory-core.ts` 只为 Juscite 启用复核。没有可核来源版本的记录保留待复核，生产维持 lightweight 默认。
- 客户端随包入口是 `client/index.js`，由 `packaging/scripts/build-dsh-client.mjs` 从 `client/memory-client.tsx` 构建。MemOS 运行入口是 vendor 的 `dist/core/pipeline/memory-core.js`。打包脚本将整个候选插件池镜像到 `juscite/plugins/dsh-engine`，发布前须先构建 MemOS 及客户端。
- `legal-experience.js` 为本仓实现。回环运输取本仓 `cases/leads.js` 的请求形状，保留 127.0.0.1、cookie 和取消，不复制案件业务。
