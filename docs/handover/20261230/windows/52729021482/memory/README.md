# B10 的三项依赖核查

取证基准 `d89e2d09`。原 `tools/license-scan.mjs:24–32` 的许可集不含 MPL-2.0、LGPL-2.1-only 和 LGPL-3.0-or-later。以下证据只判断是否能移除依赖，未给出新的许可豁免。

## 不能直接移除的两个组件

- **ical.js 2.2.1**。A2、A4、A5。见 `runtime/package-lock.json:3025–3029` 和 `packaging/THIRD-PARTY-NOTICES.md:188`，未修改的 [上游包](https://github.com/kewisch/ical.js/tree/v2.2.1) 随附 MPL-2.0 原文。`plugins/dsh-engine/schedule-links/calendar.js:171–173、223–238、275` 用它解析与导出 ICS、处理重复例外和时区。现有 tsdav 处理同步协议，lunar-javascript 处理历法。两者都不能代替上述操作。`probes/probe-134-hub-capabilities.mjs:72–81` 锁定版本，`probes/absorb-P08.suite.mjs:1959–1978` 有跨日例外与循环日程样本。
- **docxtpl 0.20.2**。A6。Office 的 `docxtpl-0.20.2.dist-info/SOURCE.md` 指向 [固定源码](https://github.com/elapouya/python-docx-template/tree/1f143fbe86c19ecb28c3205d5f4b1547c7e2d7ad)，METADATA 声明 LGPL-2.1-only，随附 LICENSE.txt。声明第 21、44 行列两份 wheel。`plugins/dsh-engine/docs/templates-mod/batches-render.js:101–142` 的 docxtpl 与 mixed 都调用 `packaging/assets-src/skills/legal_document_formatting/scripts/docx_worker.py:1713–1715、1747–1752、4823–4824`，要求 Jinja 严格缺参、转义和变量识别。旧标量引擎无法处理这些模板，当前 P02-W01 第 3276–3279 行有原 worker 断言。独立 interview-runtime 还有 Docassemble 的 `base/parse.py:28、5150`、`filter/docx.py:9` 和 `filter/image_docx.py:2`。只删 Office 版本会破坏文书工作器，保留另一份无法补足。

## 可按 Juscite 实际入口缩减的组件

A5 的 `@img/sharp-win32-x64` 0.34.5 在 `knowledge/mem` 内。其 [上游包](https://registry.npmjs.org/@img/sharp-win32-x64/-/sharp-win32-x64-0.34.5.tgz) 声明 `Apache-2.0 AND LGPL-3.0-or-later`，README 的 LGPLv3 清单含 libvips。`plugins/dsh-engine/knowledge/upstream/MemOS/package-lock.json:1294–1304、1753–1765、3596` 锁定 Transformers 4.2.0 → sharp 0.34.5 → 该 Windows 包。Node 入口 `dist/transformers.node.mjs:17741` 顶层导入 sharp，单删二进制会破坏上游本地模型。

- Juscite 仅用 `knowledge/index.js:186` 按禁用状态挂载 `memory/index.js:76–84`，始终给核心注入本机 1024 维向量服务。见 `plugins/dsh-engine/PROVENANCE.md:2068–2079、2117–2126`。KS 实际用 `ks/raw-model.mjs:31–32` 的 **runtime 根** ONNX 与 Xenova tokenizer，这条链保留。
- MemOS 的 `core/pipeline/memory-core.ts:375–425` 只在未注入时执行默认工厂，初始化异常设空。`core/embedding/embedder.ts:12–14、284、317–334` 的错误处理不会改用 MiniLM。被排除的依赖在本次 dist 和宿主 memory 模块中的直接入口仅为 `core/embedding/providers/local.ts:137`。上游单独运行的 `bridge.cts:313`、`bridge.mts:260`、`server/routes/models.ts:165`、`adapters/host-bridge/index.ts:154`、`adapters/deepseek-harness/index.ts:277` 仍能走默认工厂。它们未由 Juscite 的 `knowledge/package.json:16–21` 导出或经主程序调用。应保留上游开发树的完整安装和源码声明，分发范围限定为 Juscite 宿主。
- 仅在构建暂存副本将该 Transformers 依赖划入开发组，保留库内原件和锁文件。分发的 `mem/package.json` 只有这一项改变，调整前后同为 5,974 字节，MIT 声明未变。用旧版 `check_redistribution.py:241` 比对分发清单，会看到这项差异。

## 实测

[差异表](diff.txt) 为 Linux 上 npm 11.20.0 选择 Windows x64 平台依赖的结果。原 62 包按现有规则过滤后，2,587 个文件与 52697442911 Windows 实物清单逐一同路径同字节。缩减至 13 包，保留 1,056 件，减少 1,531 件共 365,126,083 字节。仅计 `knowledge/mem/node_modules`，未计分发元数据、ASAR 及安装器压缩变化。另做完全离线安装比对，13 包文件树与联网试验一致。该组结果仅代表 Linux 上的依赖选择，Windows 实物核对见上级目录。

[测试回执](tests.txt) 保留两次不完整夹具失败。补齐 KS 对应 Linux 原生件及缺的组件、cases、skills 后，未改动的 P15 三组全部通过，含旧记忆导入幂等、无 dense 检索、模型或维度错误、隐私与独立进程重启。另在紧凑目录使用原始与试验两种包声明分别挂载，强制本地 dense 返回 HTTP 503。两次都完成记录写入、解析、重挂后读回，均未尝试加载 HF 或其 Windows sharp。此项使用真实宿主和 SQLite、合成数据及故障响应，未测真实模型推理。

## 复验命令

以 `d89e2d09` 的 Linux 检出为根，需现成 runtime 的 dist 和依赖、上游 MemOS 已编译 dist 及 Node 26.13.1。将 `audit` 设为本报告目录的绝对路径。只写临时目录。

```bash
set -euo pipefail
w=$(mktemp -d)
export npm_config_cache="$w/cache"
kb=plugins/dsh-engine/knowledge
for mode in all reduced reduced-linux; do
  mkdir "$w/$mode"
  cp "$kb/upstream/MemOS"/package{,-lock}.json "$w/$mode/"
done
(cd "$w" && node "$audit/stage-trial.mjs")
for mode in all reduced reduced-linux; do
  os=win32
  if [ "$mode" = reduced-linux ]; then os=linux; fi
  (cd "$w/$mode" && npm ci --os="$os" --cpu=x64 --omit=dev --no-bin-links --ignore-scripts --no-audit --no-fund)
  cmp "$w/all/package-lock.json" "$w/$mode/package-lock.json"
done
node "$audit/check-diff.mjs" "$w"
t="$w/check"
mkdir -p "$t"/{probes,runtime}
git archive d89e2d09 plugins/dsh-engine/{cases,skills,knowledge,plugins.json} shell-source/src/renderer/src/components/settings-section-memory.tsx | tar xf - -C "$t"
cp probes/absorb-{run,rig,suite,P15.suite}.mjs "$t/probes/"
cp -a runtime/{dist,dsh-shims,package.json} "$t/runtime/"
ln -s "$PWD/runtime/node_modules" "$t/runtime/node_modules"
cp -a "$kb/upstream/MemOS/dist" "$w/reduced-linux/node_modules" "$t/$kb/upstream/MemOS/"
ks="$t/$kb/ks/node_modules"
cp runtime/node_modules/better-sqlite3/prebuilds/linux-x64.node "$ks/better-sqlite3/prebuilds/"
npm install --ignore-scripts --no-audit --no-fund --prefix "$w/local" @node-rs/jieba-linux-x64-gnu@2.0.4
cp -a "$w/local/node_modules/@node-rs/jieba-linux-x64-gnu" "$ks/@node-rs/"
(cd "$t" && node probes/absorb-run.mjs P15)
mv "$t/$kb/upstream/MemOS" "$w/original"
mkdir "$t/$kb/mem"
(cd "$w/original" && tar cf - --exclude='*.d.ts' --exclude='*.d.cts' --exclude='*.d.mts' --exclude='*.map' --exclude='.package-lock.json' package.json package-lock.json README.md LICENSE.txt templates dist node_modules) | tar xf - -C "$t/$kb/mem"
cp "$audit/compact-smoke.mjs" "$t/probes/"
(cd "$t" && node probes/compact-smoke.mjs)
cp "$w/reduced/package.json" "$t/$kb/mem/"
(cd "$t" && node probes/compact-smoke.mjs)
```
