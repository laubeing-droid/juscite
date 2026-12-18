// P02-W58（A0816）：docs 客户端打包入口说明。
// 现仓共享构建脚本 packaging/scripts/build-dsh-client.mjs（esbuild）已可收 TSX 入口，
// 并沿 shell-source/node_modules 静态内联 react-markdown 10.1.0 / remark-gfm 4.0.1
// 与 react-dom/server.browser 子入口；react 仍保持宿主 external（同实例）。
// 不新增 Vite/CJS 包装或第二构建器——本文件只声明入口，供统一 clientBundle 构建链识别。
import './client/src/entry'

export const entry = ['client/docs-client.js']
export const moduleId = '@juscite/dsh-docs/client'
export const output = 'client/index.js'

export default { entry, moduleId, output }
