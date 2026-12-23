# legal/client 资产来源登记（SOURCE.md）

本目录随包资产的来源与许可状态。登记义务见施工方案「来源许可与声明义务」四条。

## law-library-view.js（legacy-host 提取件 + P05-W61 lawApi 适配）

- 来源：本机安装的 legacy-host 桌面客户端 renderer bundle（竞品观察件，无公开源仓、无 LICENSE/NOTICE 原件可迁——闭源应用提取件，故本目录不设 LICENSE.txt，也不标任何宽许可）
- 提取登记：`legacy-host-law-view-original.mjs.source.json`（同目录），原格式化件 `补读源码/legacy-host-renderer-readable.js`，根符号 `mk`，导出 `LawLibraryView`，28 个 binding 闭包整体提取
- 提取后等值探针：`补读源码/legacy-host-law-view-probe.json`（真 React 渲染「法律法规」首屏，passed=true）
- 改动（P05-W61，全部在文件头注逐条列名）：`mk` → `LawLibraryView({ lawApi })`；window.<legacy-host>.invoke/on 全部改局部 lawApi（./law-api.js）；删 legacy-host 壳耦合段（provider 清单 $d、AI 徽章 store、页头 titlebar 拖锚）→ 本文件内 PageHeader；K0059 效力组差异（current 只含官方标注现行、unknown 独立可筛不冒现行、增 expired）；文案去 legacy-host 化；import './law-library.css'。目录检索/关键词高亮/上下匹配/字号/版本沿革/翻页/官方来源按钮保原功能。
- 法源控制台工具栏（A1092）不在本文件，归其票。

## law-api.js / research-library.js / law-library.css（P05-W61 本仓新写）

- `law-api.js`：createLawApi(runtimeRequest)——现壳 runtimeRequest 封装
  /api/juscite-legal/laws/{status,search,facets,documents/:id,articles} 与既有
  R 更新三入口；不设全局 legacy-host。openSource 仅 http(s) 经 dsGui.openExternal。
- `research-library.js`：ResearchLibraryView（K0196 缺口补齐）——检索/定位→
  详情→选时点效力闸→闸 ALLOWED 才可复制现行引文（citationText 纯函数可测）。
- `law-library.css`：按 legacy-host 组件实际类名新写（legacy-host 提取件无样式表原件），
  全部规则作用域 .juscite-law-library，沿壳 CSS 变量；经构建器内联并随插件
  卸载清理。
- `legal-client.js`：PREP-01 骨架 + P05-W61 追加（lawApi 接线、legal-research
  第二页签、头部追加规则）。

## legal-client.js（本仓新写）

- 公共准备 PREP-01 源入口：import 上述 law-library-view.js，`export default {apply(ctx)}`，
  ctx.slots 登记 `sidebar.pages` key=`legal-library`（scope=application，category=knowledge）。
- 产物 `client/index.js` 只由 `node packaging/scripts/build-dsh-client.mjs`（模块 ID `@juscite/dsh-legal/client`）生成，不手改。

## legal-client.js（本仓新写）

- 公共准备 PREP-01 源入口：import 上述 law-library-view.js，`export default {apply(ctx)}`，
  ctx.slots 登记 `sidebar.pages` key=`legal-library`（scope=application，category=knowledge）。
- 产物 `client/index.js` 只由 `node packaging/scripts/build-dsh-client.mjs`（模块 ID `@juscite/dsh-legal/client`）生成，不手改。
