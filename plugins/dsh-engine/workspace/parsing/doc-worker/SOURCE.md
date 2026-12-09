# parsing/doc-worker — doc-worker 文档解析 worker（Node 接线实证版）来源登记

| 来源仓库 | 许可 | 取材方式 | 落点 |
|---|---|---|---|
| juscite-doc-worker-261205-v1.3.7 | 无许可文件（未授予复制权） | 取复制原件（业主自有授权/另获授权，业主 2026-12-08 掌握） | `documentWorker.js`、`chunks/` 9 件 |
| doc-worker文档worker-Node接线实证 | 无许可文件（同上；系本仓施工线在竞品原件上的运输补丁实证包） | 取复制原件 | 整目录（含 b1 分派扩展） |
| OpenContracts（b1 解析能力不在其内，无涉） | — | — | — |

## 明细

- `documentWorker.js`：原 `juscite-doc-worker-261205-v1.3.7/source/out/main/documentWorker.js`
  经 `补读源码/doc-worker文档worker-Node接线实证` 的 transport_patch（仅原 85–94 行 Electron
  parentPort 换 Node IPC：`process.on('message')` / `process.send`；parse/dispatch 算法
  零改写），再原样复制到本目录（零改动，见下）。
- `chunks/`（admissionLimits、documentWorkerProtocol、excelParser、markdownParser、
  pdfPageExtractor、pdfParser、tableProfiler、txtParser、wordParser 共 9 件）：原样复制，
  零改动。
- `source-esm/`（b1：EPUB/PPTX/HTML/CSV 分派 15 件 + shared/b1ImportSettings.js +
  package.json(type:module)）：SOURCE.json `b1_extension` 记录的原分派扩展，原样复制。
- `package.json`（本目录）：**本包新写**，仅 `{"type":"commonjs"}` 一行——因 workspace
  package.json 为 ESM 仓，须把复制来的 CJS 闭包圈回 CommonJS（source-esm 自带
  type:module 声明不受影响）。算法零涉。
- 运行依赖：36 个 npm 包原件平铺在 `../../vendor/doc-worker-worker/`（xlsx 为已备官方
  0.20.3；各包自带 LICENSE 原样保留），worker 子进程以 `NODE_PATH` 指向该目录解析。
- 隔离探针：`补读源码/doc-worker文档worker-Node接线实证/probe-result.json`、`b1-tests.tap`。

## 复制件改动声明

复制件（documentWorker.js、chunks/*、source-esm/**）零改动，无文件头补注义务；
接线改动（fork/NODE_PATH/超时/取消）全部发生在 `../../extract.mjs` 与
`../../intake-document.js`（各自文件头注明）。

## 不标宽许可声明

来源无许可文件：本目录全部复制件不标 MIT 或其他宽许可（义务 3）。
