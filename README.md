# juscite

Juscite 法律工作台 —— 运行时内核工程（新写）。

**架构**：Kun 系壳产物（前端/功能 100% 保留，原样组装）+ 本仓新写的最小 shim runtime
（壳契约 HTTP/SSE + SQLite 存储 + opencode v1.19.5 委托 + 工具 MCP 暴露）+
electron-builder 打包（NSIS + 便携 zip）。

## 目录

```
runtime/     shim runtime（TS，Node ESM）——被壳以 Electron+RUN_AS_NODE spawn
packaging/   electron-builder 配置与脚本（标识扫描/哈希基线）
probes/      验收探针（对应 docs/feature-checklist.md）
docs/        考古报告 / 施工规格 / 功能清单
vendor/shell/  壳产物组装区（本地组装，不入库）
vendor/opencode/  opencode 内核二进制（哈希基线跟踪，不入库）
```

## 文档索引

- [docs/spec-shim-runtime.md](docs/spec-shim-runtime.md) —— shim runtime 施工规格（单一真相）
- [docs/feature-checklist.md](docs/feature-checklist.md) —— 54 项功能验收清单
- [docs/archaeology/](docs/archaeology/) —— 四份只读考古报告（对接事实来源）

## 施工规则（红线）

1. 所有外部代码（原产品仓/上游仓/历史现场）**只读借鉴：可照抄逻辑、可优化重写、禁止直接复制文件**
2. 壳 bundle 永不修改；换内核只动 `runtime/`
3. opencode 内核钉版 v1.19.5（npm 渠道，SHA-256 基线入库）；`@opencode-ai/sdk` 精确版本无 `^`；import 门禁：非 delegate 层 import SDK 即构建失败
4. 功能零削减（docs/feature-checklist.md 54 项逐项验收）；异常具名记录，不静默降级
5. 品牌物料唯一来源 = 工作区 `juscite-trademark-2026-11-06-wordmark-oneline/`；交付物零旧名
6. 不自动 push
