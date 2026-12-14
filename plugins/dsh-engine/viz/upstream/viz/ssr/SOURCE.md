# P12-W24 · 本机 SVG SSR

2026-12-14 从 plugins/dsh-engine/viz/package-lock.json 所定的现有开发依赖中选择绘图模块，使用 shell-source 已锁定的 esbuild 打成 Node CommonJS，保留法律声明。只从业务映射输入数据。没有动态脚本、在线服务或第二套客户端 React。宿主挂载插件时不复制 devDependencies，因此在这里发布单一受限构建。

| npm 原件 | 权利与本地原文 |
| --- | --- |
| https://registry.npmjs.org/echarts/-/echarts-5.6.0.tgz | Apache-2.0，echarts/LICENSE.txt、NOTICE、licenses/LICENSE-d3 |
| https://registry.npmjs.org/zrender/-/zrender-5.6.1.tgz | BSD-3-Clause，zrender/LICENSE.txt |
| https://registry.npmjs.org/tslib/-/tslib-2.3.0.tgz | 0BSD，tslib/LICENSE.txt、CopyrightNotice.txt |

在已有锁定依赖的源码根执行以下 Node CJS。产物为本目录 echarts.cjs，metafile 输入包应仅为表中三项。

```js
const {buildSync}=require('./shell-source/node_modules/esbuild')
const path=require('node:path')
const contents=`
import {init,use} from 'echarts/core'
import {BarChart,LineChart,HeatmapChart,ScatterChart,TreemapChart,RadarChart,ParallelChart,GaugeChart,PieChart} from 'echarts/charts'
import {GridComponent,TitleComponent,LegendComponent,MarkLineComponent,CalendarComponent,VisualMapComponent,RadarComponent,ParallelComponent} from 'echarts/components'
import {SVGRenderer} from 'echarts/renderers'
use([SVGRenderer,BarChart,LineChart,HeatmapChart,ScatterChart,TreemapChart,RadarChart,ParallelChart,GaugeChart,PieChart,GridComponent,TitleComponent,LegendComponent,MarkLineComponent,CalendarComponent,VisualMapComponent,RadarComponent,ParallelComponent])
export {init}
`
const out=buildSync({stdin:{contents,resolveDir:path.resolve('plugins/dsh-engine/viz')},bundle:true,format:'cjs',platform:'node',target:'node22',minify:true,legalComments:'eof',define:{'process.env.NODE_ENV':'"production"'},metafile:true,outfile:'plugins/dsh-engine/viz/upstream/viz/ssr/echarts.cjs'})
console.log([...new Set(Object.keys(out.metafile.inputs).filter(x=>x.includes('node_modules/')).map(x=>x.split('node_modules/').pop().split('/')[0]))])

```
