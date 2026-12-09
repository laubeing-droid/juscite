# vendor/web-reader — 来源登记（P05-W21 / A0995）

本目录是 workspace 插件 web-research.mjs 的 pageReader 依赖树（受控静态网页读取）。
安装方式：`npm install --ignore-scripts --no-audit --no-fund linkedom defuddle undici`
（2026-12-10，生产依赖闭包整树 vendored，剔除各包 test/tests/__tests__ 与 *.md）。

| 包 | 版本 | 许可 | 用途 |
|---|---|---|---|
| linkedom | 0.18.x（安装时最新兼容版） | ISC | HTML 解析（DOM，不执行页面脚本） |
| defuddle | 0.19.13 | MIT | 正文提取（markdown 输出），node 入口 `dist/node.js` |
| undici | 8.14.1 | MIT | 受控 fetch 的连接级校验（Agent connect lookup 每跳复核私网地址） |
| （其余为上述三包的生产依赖闭包，随树保留，各包内自带 LICENSE/授权说明） | | | |

许可义务：
- 各包 LICENSE/授权说明随包保留（见各包目录内 LICENSE* 文件）。
- 本目录不与产品其他代码混合署名；对外披露随 packaging/THIRD-PARTY-NOTICES.md 生成面。
- 不得将本目录标成产品自有 MIT 之外的许可，也不得移除各包许可文件。
