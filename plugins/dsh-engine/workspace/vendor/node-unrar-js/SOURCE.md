# node-unrar-js 2.0.2

P11-W03 的 RAR 只读解包引擎。来源为doc-heuristics v0.3.24 发行依赖 source/node_modules/node-unrar-js，与 [项目](https://github.com/YuJianrong/node-unrar.js) 名称、版本及 package.json 对应。保留取件目录的全部发行文件，入口 dist/index.esm.js 及 dist/js/unrar.wasm 在专用 Worker 中从随包位置加载。未改动上游字节。额外提供 LICENSE.txt（与 LICENSE.md 相同）、此记录及 Git 二进制保真属性。

JavaScript 封装遵循 Jianrong Yu 的 MIT 许可。UnRAR 原生解包引擎另受 [RARLAB 许可中的 UnRAR 限制](https://www.rarlab.com/license.htm) 约束。只能将该引擎用于解包，不得利用或改造其源代码或二进制来重新实现 RAR 专有压缩算法。本插件没有 RAR 压缩或创建命令。测试只按 [公开 RAR 5 文件格式](https://www.rarlab.com/technote.htm) 自行拼装存储模式的合成数据，不使用引擎逆向编码。
