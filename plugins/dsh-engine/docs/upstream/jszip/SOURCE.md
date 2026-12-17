# JSZip 3.10.2 许可保留（P06-W52）

- 包：`jszip` 3.10.2（npm，`https://github.com/Stuk/jszip.git`）。
- 许可：`(MIT OR GPL-3.0-or-later)`（双许可，二选一；`LICENSE.markdown` 为 npm 包内许可全文原件，含 MIT 与 GPLv3 两份文本，原样复制未改）。
- 位置：`plugins/dsh-engine/docs/upstream/jszip/LICENSE.markdown`。
- 用途：`plugins/dsh-engine/docs/xlsx.mjs` 的 `buildXlsxWorkbook` 经 `import JSZip from 'jszip'` 构建 .xlsx（OOXML）工作簿；`docs/package.json` dependencies 以精确版本 `"jszip": "3.10.2"` 钉版，复用 runtime 锁定闭包的 3.10.2（`runtime/package-lock.json` 同版本），不安装第二份 `node_modules`。
- 来源总登记见 `plugins/dsh-engine/PROVENANCE.md` P06-W52 节。
