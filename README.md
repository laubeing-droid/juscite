# juscite

Juscite 法律工作台 —— 运行时内核工程（新写）。

**架构**：壳重建源码（`shell-source/`，0.4.0 前端源码接管——重建渲染层+main/preload
替换 vendored 产物，行为等价+业主批源码级改造逐项入账）+ 本仓新写的 shim runtime
（壳契约 HTTP/SSE + SQLite 存储 + Pi 单核委托（@earendil-works/pi-agent-core 1.7.0，
#165 换核；旧 opencode v1.19.5 委托随 #165 §6.1 全仓清退退役）+ 工具 MCP 暴露）+
electron-builder 打包（NSIS + 便携 zip，现行交付=0.4.0，见 docs/internal/VERIFICATION §16）。

## 目录

```
runtime/       shim runtime（TS，Node ESM）——被壳以 Electron+RUN_AS_NODE spawn
shell-source/  壳重建源码工程（renderer/main/preload；gate shellbuild+shellmain 接管交付面）
packaging/     electron-builder 配置与脚本（资产正本 assets-src/ 哈希基线/组装链）
probes/        验收探针（对应 docs/feature-checklist.md）
docs/          考古报告 / 施工规格 / 功能清单（internal/ 本地账不入库）
```

## 文档索引

- [docs/spec-shim-runtime.md](docs/spec-shim-runtime.md) —— shim runtime 施工规格（单一真相）
- [docs/feature-checklist.md](docs/feature-checklist.md) —— 62 行功能验收清单（机检计数）
- [docs/defect-probe-map.md](docs/defect-probe-map.md) —— 缺陷↔探针映射权威正本
- [docs/archaeology/](docs/archaeology/) —— 四份只读考古报告（对接事实来源）

## 施工规则（红线）

1. 所有外部代码（原产品仓/上游仓/历史现场）**只读借鉴：可照抄逻辑、可优化重写、禁止直接复制文件**
2. 壳施工面 = `shell-source/` 重建源码（0.4.0 前端源码接管后 vendored bundle 退场；
   源码级改进须业主逐项批准入账）；换内核只动 `runtime/`
3. Pi 单核钉版 `@earendil-works/pi-agent-core@1.7.0` + `@earendil-works/pi-ai@1.7.0`（#165 S0 精确直接依赖；#165 S4R 起旧内核钉版行退役）；`@opencode-ai/*` 全 runtime 禁装（旧内核 SDK 随 §6.1 清退出树；probes/check-import-boundary.mjs 机检防回装；旧 EXE 历史 SHA-256 记录=packaging/hashes/opencode.exe.sha256 保全）
4. 功能零削减（docs/feature-checklist.md 62 行逐项验收）；异常具名记录，不静默降级
5. 品牌物料唯一来源 = 工作区 `juscite-trademark-2026-11-06-wordmark-oneline/`；交付物零旧名
6. 不自动 push（push 须业主明示开工令，单 commit 直推 origin/master）
