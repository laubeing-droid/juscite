# vendor/web-reader — 来源登记（P05-W21 / A0995）

P02-W17 修复归档丢失被忽略的 node_modules。受控网页读取改用 reader.cjs。依赖版本来自 2026-12-10 的原安装树，锁文件保留 npm 来源与完整性记录。运行时无需联网安装。

在空临时目录将 dependencies.lock.json 复制为 package-lock.json，执行以下命令。生成文件复制回本目录。canvas 使用 linkedom 自带的无图形环境实现。重新构建后按 esbuild 元数据核对实际进入产物的模块及许可。

```powershell
node -e "require('fs').writeFileSync('package.json',JSON.stringify(require('./package-lock.json').packages['']))"
npm ci --ignore-scripts --no-audit --no-fund
Set-Content entry.mjs "export {Agent,fetch} from 'undici';export {parseHTML} from 'linkedom';export {Defuddle} from './node_modules/defuddle/dist/node.js';" -Encoding utf8
# 采用 shell-source 安装的 esbuild 0.25.12
esbuild entry.mjs --bundle --minify-whitespace --line-limit=160 --platform=node --target=node26 --format=cjs --legal-comments=inline --alias:canvas=./node_modules/linkedom/commonjs/canvas-shim.cjs --outfile=reader.cjs --metafile=meta.json
```

mathml-to-latex 1.8.0 的 npm 包未附 LICENSE.md，按 npm gitHead 从 [原提交](https://github.com/asnunes/mathml-to-latex/blob/8c103074e8d337aeb0ca1097c610a6f5502655c0/LICENSE.md) 补齐。

| 包 | 版本 | 许可 | 用途 |
|---|---|---|---|
| linkedom | 0.18.15 | ISC | HTML 解析（DOM，不执行页面脚本） |
| defuddle | 0.19.13 | MIT | 正文提取（markdown 输出），node 入口 `dist/node.js` |
| undici | 8.14.1 | MIT | 受控 fetch 的连接级校验（Agent connect lookup 每跳复核私网地址） |
| （其余为上述三包的生产依赖闭包，实际打入的 26 份组件许可按版本列在 LICENSE.txt） | | | |

许可义务：
- 各包 LICENSE/授权说明随包保留（见 LICENSE.txt）。
- 本目录不与产品其他代码混合署名；对外披露随 packaging/THIRD-PARTY-NOTICES.md 生成面。
- 不得将本目录标成产品自有 MIT 之外的许可，也不得移除各包许可文件。
