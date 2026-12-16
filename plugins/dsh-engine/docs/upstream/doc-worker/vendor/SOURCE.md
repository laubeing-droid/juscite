# upstream/doc-worker/vendor 来源登记（P02-W05）

从 juscite-doc-worker-261205-v1.3.7 克隆 `source/node_modules/` 原样复制的两个运行依赖，
钉原已安装版本（A0991：不为去依赖硬改模板，明确两个依赖）：

| 目录 | 包 | 版本 | 许可 | 用途 |
|---|---|---|---|---|
| `pizzip/` | pizzip | 3.2.0（原安装版） | MIT OR GPL-3.0（`LICENSE.markdown` 原样保留） | 起诉状 Docxtemplater 模板导出的 ZIP 读写 |
| `docxtemplater/` | docxtemplater | 3.69.3（原安装版） | MIT（`LICENSE.md` 原样保留） | 起诉状模板标签渲染（模板为 `{x}` Docxtemplater 语法，与现 docxtpl 不兼容，按记录保窄导出函数） |
| `docxtemplater/node_modules/@xmldom/xmldom/` | @xmldom/xmldom | 0.9.10（doc-worker 原安装版，嵌套保留） | MIT | docxtemplater 的 XML 解析依赖（只使用 DOMParser/XMLSerializer） |

复制时仅删除了构建/开发产物（`dist/`、`es6/`、`build/`、webpack/eslint 配置、
类型声明与 sourcemap）；运行代码（`js/`）、各包 `package.json`、许可文件与嵌套
运行依赖未改动。清理明细：

- pizzip：删 `dist/`、`es6/`、`utils/`、`vendor/`、`symlink.sh`、`eslint.config.mjs`、`webpack.config.js`、`CHANGES.md`、`README.markdown`；保留 `js/`、`node_modules/`（内含其运行依赖 pako）、`package.json`、`LICENSE.markdown`。
- docxtemplater：删 `build/`、`*.test-d.ts`、`js/*.map`、`js/*.test-d.ts`、`js/memory-test.js`、`js/debugger-module.js`、`webpack.config.js`；保留 `js/`（含 `browser-versions/`）、`package.json`、`LICENSE.md`；嵌套补回 doc-worker 原安装的 `@xmldom/xmldom@0.9.10`（本地 vendor 隔离，不写共享 node_modules）。

不得把以上文件或其改件标成 MIT 以外的宽许可（pizzip 为 MIT OR GPL-3.0 双许可，
按原样随附其许可文本）。
