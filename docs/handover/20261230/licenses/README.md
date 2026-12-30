# Windows 候选依赖与再分发核查

核查对象是提交 `cf1970d101f7243cc371bf088a987fe296978f24` 及 Windows 作业 52612841899 留存的 73,440 行安装清单。作业构建为 `2883c6f5`，后续 `cf1970d1` 只补验收记录。证据表记录实物路径、安装清单摘要及对应的来源。此次对照没有运行 Windows 安装器，新安装结果须由新作业单独提供。没有重写原有验收基线、许可文件或失败断言。

## 审计结果

| 对象 | 实物和源码 | 判断 |
|---|---|---|
| 第三方声明 | 安装件 `resources/document/THIRD-PARTY-NOTICES.md` 与原两份声明一致，摘要 `807068b9…` | 文本过期。生成器只枚举顶层，随包文件在新增 §12 后也未重出。已按实际来源重生成两份相同声明，连续两轮均为 `357b731b…`。 |
| Python 离线目录 | `tools/gate.ps1` 镜像整个 `packaging/pip-wheels`。顶层 69 件，interview 73 件。142 条路径对应 133 种文件字节及 127 个不同名称版本 | 旧 61 个名称版本仍在，新增加 66 个名称版本。按逐文件的名称、版本和许可字段比较，旧表未覆盖 69 条路径，其中根目录 8 条、子目录 61 条。补丁按路径列出，独立解析 wheel 后 142 条全部吻合。 |
| 其他 Python 组件 | 此目录外另有 8 个 wheel，位置见 summary.json。136 份已安装 dist-info/METADATA 中，111 份与离线 wheel 内原件一致，25 份与 assets-src 原件一致 | 此次 §1 只列该离线目录。其余 8 件与各运行时需要按各自许可证和来源核权。 |
| OfficeCLI | 0.3.0 审计及 `probes/repromats/b10-licenses/shipped-snapshot-synthetic-lock.json` 记载 @officecli/officecli 1.0.143。当前 runtime 锁无此包，Windows 清单无匹配路径 | §2 区分历史分发。A4 仍要求该包，旧断言保留。 |
| 脱敏通道 | `packaging/anonymizer-runtime-lock.json` 与安装凭据一致。插件 @juscite/dsh-anonymizer-bundle 0.1.0 声明 MIT，@juscite/privacy-engine 0.1.0 未单列 license。LegalTech CC 的原始 MIT 在根 LICENSE、python/lcc/LICENSE.txt 及插件 vendor 副本相同 | 旧 §8 将已换源的插件记为 Apache-2.0 旧包。内置通道与离线 Python legal-cn-anonymizer 0.1.0 分列，保留各自实际来源。 |
| Flint Chart MCP | 1.2.0，安装清单逐一对应 196 个依赖清单，184 顶层加 12 嵌套。根 LICENSE 与 LICENSE.txt 同字节 | §12 随包声明补入。原 SOURCE.md 记为 196 顶层，与目录不一致，保留来源原件。 |
| MemOS | `plugins/dsh-engine/knowledge/upstream/MemOS` 的 LICENSE.txt 及 package.json 与实际 `knowledge/mem/` 相同。上游 commit `3a16e5fe3048a209f722806f4123fa2e533588fd` 来自 PROVENANCE.md。Apache-2.0 仓根和 MIT 子包 @memtensor/memos-local-plugin 2.0.16-beta.1 分别记录 | 62 个依赖。@img/sharp-win32-x64 0.34.5 声明 Apache-2.0 AND LGPL-3.0-or-later。包内 LICENSE 为 Apache-2.0，README 另列各组件，versions.json 记 libvips 8.17.3。需核完整许可、对应源码及替换条件。 |
| FFmpeg | 视频插件随包 LICENSE.txt 与 SOURCE.txt 均与来源字节相同，所标 BtbN 构建为 `ffmpeg-n9.0.2-57-gd838f9f9ae-win64-lgpl-9.0.zip`。安装清单另有 ffmpeg.exe | §14 具名披露。SOURCE.txt 只给 9.0 发行源码及通用构建脚本，无法证明该构建及依赖的精确对应源码可取得。与 Electron 自带 ffmpeg.dll 分开核权。 |
| 演示材料 | `plugins/dsh-engine/cases/assets/demo-case` 六件与安装件逐字节相同，SOURCE.md 在源码仓库。6e9ecb4d 记原样复制、无许可文件、对外分发前核权。46c816ef 只改来源别名。PROVENANCE.md 第 6132 至 6134 行亦载明 | #60 在本仓对应附件解析超时，评论中涉及等待推送授权，未查得上游公开再分发授权。依既有约定保留体验功能，禁止据此宣称可对外发版。 |

演示材料由 cases 的 package.json 和 index.js 引入。用户点击面板「一键体验演示案件」后才由 POST /api/juscite-cases/demo/create 触发，缺一件会报 demo_asset_missing。实调 seedDemoAssets() 六件正文和用途均非空，全部 fictional=true、verified=false。原有 probes/absorb-P12.suite.mjs 第 10414 至 10451、10638、12258 至 12262 行仍检查六件、回滚、删除后不自动恢复、重开和虚构属性。本项只执行了读取函数。

## 实扫范围与限制

- 依 Windows 安装清单按 node_modules 下真实包根检出 818 个 package.json。按锁定 SRI 复核缓存归档，或以同路径项目来源对照，817 个与安装清单逐字节一致。剩余 xlsx 0.20.3 只有锁项和安装路径，官方 CDN 请求返回 HTTP 403。本地副本 LICENSE 与安装件相同，package.json 摘要有别，未以该副本替代官方包验收。区分锁记录、清单原件和完整二进制来源，具体证据见 npm.tsv。
- 41 个包根没有独立 LICENSE、COPYING 或 NOTICE 名文件。仅据此无法确认缺件。例如 js 内可含声明。六个 license 字段为空的清单包括三个项目私有 shim、json-bignum 和 prelude-ls（两者 LICENSE 与安装件相同）、taffydb（taffy.js 内 BSD 声明，文件与安装件相同）。
- 142 个离线 wheel 中，有 8 个未找到单独的许可证文件，其中 interview 的 docxtpl、oauth2client、ordered-set、ua-parser-builtins、user-agents 均有安装件 resources/interview-runtime/licenses 下配套原件，5 份均与仓库一致。其余 flatbuffers 源文件含 Apache-2.0 头，Hyphenate 元数据为 Public Domain，odfpy 的 METADATA 列出 Apache、GPL、LGPL 分类而源码含 LGPL 声明。不得据分类器推断有权任选许可。
- 原 probe-b10-licenses 首次 12/23。在 Linux 依赖树准备后 13/23，退出码 1。A2 仍报 ical.js 的 MPL-2.0，A3 的八个依赖断言通过。A4、A5、A6 和 B1 至 B6 缺 Windows 应用目录、ASAR 或指定工具目录。C 组读取历史证据快照。完整失败项见保留日志。
- 原 tools/license-scan 单独扫本机 runtime 顶层 364、Flint 顶层 184、Office Python 26。除 ical.js 外，两项 resvg 均报 MPL-2.0。cffi 的 MIT-0 在当前白名单外，pytesseract 的 Apache License 2.0 字面与 Apache-2.0 不同。两者有随附文本。docxtpl 的 LGPL-2.1-only 需核履行条件，见 Office Python 下源码和对应 dist-info/SOURCE.md。白名单告警没有被豁免。MPL、LGPL 及二进制发行材料须结合实际分发方式核查源码可用性和适用义务。
- 本报告限于依赖与声明核对。工具只抽取可识别清单，不涵盖所有编译入库代码、ASAR 内全部文件、上游授权链及各法域分发义务。上述未确认事项保留为对外发布边界。

## 复验

从仓库根在临时工作副本运行。先设置 PAYLOAD 指向保留的 Windows 安装清单，AUDIT 指向本报告所在目录，OUT 指向临时工作目录。若已有锁定工具区可直接指定 JUSCITE_TOOLS_ROOT。离线脚本的 --npm-cache 可重复传参，缺少归档时会保留仅按锁路径匹配或待核实的记录。脚本退出码只检查列出的文件与声明差异，不代表再分发授权通过。

```bash
npm install --prefix "$OUT/tools" --ignore-scripts --no-audit --no-fund unzipper@0.12.5
export JUSCITE_TOOLS_ROOT="$OUT/tools"
node packaging/scripts/gen-notices.mjs
cmp packaging/THIRD-PARTY-NOTICES.md packaging/assets-src/document/THIRD-PARTY-NOTICES.md
python3 "$AUDIT/check_redistribution.py" "$PAYLOAD" "$OUT/proof" --revision cf1970d1 --npm-cache "$(npm config get cache)"
node tools/license-scan.mjs --site packaging/assets-src/office-runtime/python/Lib/site-packages --tools packaging/assets-src/mcp/flint-chart-mcp/node_modules --json "$OUT/scan.json"
node probes/probe-b10-licenses.mjs
```

对照历史安装件时 --revision 指定当时锁与声明的提交，--candidate 默认取工作树声明。对照新安装件时应改用构建该安装件的确切提交、对应清单和对应工作树。实际使用过的两个 npm 缓存均由本轮 Linux 预备环境产生，未收录到报告。检查器仅读取缓存中满足锁定 SRI 的压缩包，不运行包脚本。
