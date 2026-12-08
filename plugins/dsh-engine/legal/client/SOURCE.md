# legal/client 资产来源登记（SOURCE.md）

本目录随包资产的来源与许可状态。登记义务见施工方案「来源许可与声明义务」四条。

## law-library-view.js（逐字节照搬）

- 来源：本机安装的 channel 桌面客户端 renderer bundle（竞品观察件，无公开源仓、无 LICENSE/NOTICE 原件可迁——闭源应用提取件，故本目录不设 LICENSE.txt，也不标任何宽许可）
- 提取登记：`channel-law-view-original.mjs.source.json`（同目录），原格式化件 `补读源码/channel-renderer-readable.js`，根符号 `mk`，导出 `LawLibraryView`，28 个 binding 闭包整体提取，business 零改写
- 提取工具：施工方案目录 `.work/extract_channel_view.cjs`（AST binding 闭包提取，react / react/jsx-runtime 作宿主 external）
- 提取后等值探针：`补读源码/channel-law-view-probe.json`（真 React SSR 渲染「法律法规」首屏，passed=true）
- 改动：无（逐字节照搬；PREP-01 只复制，未改任何行为）
- 后续接线（各归其票，不在本目录现文件内）：`mk` 改 `LawLibraryView({lawApi})`、window.cn-ref.* 改局部 lawApi = K0074；法律页 CSS 作用域化沿 ctx.effect = P05-W05；法源控制台工具栏 = A1092

## legal-client.js（本仓新写）

- 公共准备 PREP-01 源入口：import 上述 law-library-view.js，`export default {apply(ctx)}`，
  ctx.slots 登记 `sidebar.pages` key=`legal-library`（scope=application，category=knowledge）。
- 产物 `client/index.js` 只由 `node packaging/scripts/build-dsh-client.mjs`（模块 ID `@juscite/dsh-legal/client`）生成，不手改。
