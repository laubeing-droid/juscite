# P05-W57 · 引用协议、双寻址和文档落引

- review-anchor c49b6d09c28b374b915fd0753b74d3d6b6b69caf，AGPL-3.0，见 review-anchor/LICENSE.txt。仅取 backend/src/lib/chatTools.ts:2080–2424 中 parseCitations 的尾块结构、标记缓冲闭包思路与分片逻辑，改写到 shell-source/src/renderer/src/lib/citation-content.ts，协议由实际工具回合标明。未移入其模型循环。
- upstream-doc-tools c3b0dc6c536825f099d984b2ab13db308f9e38dc，PolyForm Noncommercial 1.0.0，见 upstream-doc-tools/LICENSE.txt。apps/desktop-upstream-doc-tools/upstream-doc-tools/src/knowledge/citation-verifier.ts:68–197、257–395 的标记提取、序号区间、参考文献与逐条汇总移至 docs/citations.js，限定当前权限、真实版本与原文，标题匹配独立记录，取消模糊匹配即通过。该文件不能据宿主包的 MIT 标签对外宽许可。
- mike 72266139d777539ca8404b815402b87b19760d92，MIT，见 mike/LICENSE.txt。backend/src/modules/chat/engine/citations.ts 中编号、工作表和 A1 格址结构适配至 docs/citations.js 与 flow/index.js，使用本地工作区既有提取器。
- ms-word-addin 0740ec39ffd1e1e1ef54088a11d157cf35aa541b，Apache-2.0，见 ms-word-addin/LICENSE.txt 与 NOTICE。参考 src/office/citations.ts、anchor.ts、search.ts 的脚注、表后锚点、目录排序、检索语义，改为 docs/client/docs-client.js 内 OnlyOffice 原生方法，未引入 Office.js。

Required Notice: Copyright (c) 2026 upstream-doc-tools Contributors
Required Notice: Portions derived from Kun (https://github.com/KunAgent/Kun), Copyright (c) 2026 xingyu

仅限内部非商业候选。商业产品集成、分发、托管及服务用途需另获 upstream-doc-tools 授权，发布或联网前须核实 AGPL 对应源码和同许可义务或另行获权。
