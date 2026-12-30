# #191 壳依赖、声明及冻结清单

[原票](https://github.com/laubeing-droid/juscite/issues/191) 的旧提交为 `3cdf0d856fc23d8cbbd6160f3cdbc9794a390733`。与 `b71696eb` 比较共七个文件。六个打包和声明文件冲突，哈希文件会被 Git 自动套用。核实如下后，七件均保留 `3729575b` 版本。

| 路径 | 草稿行 | 主线行与取舍 |
|---|---|---|
| `packaging/scripts/b9x-repack.mjs` | 9、102–114 | 9、27、104–116、150–153。保留 `12b0c57f` 的装配，取代草稿直接拼接 glob。共用函数按完整路径去重，打包与落入 app-dir 后各核一次归档和磁盘。 |
| `packaging/scripts/repack-lite.mjs` | 16、101–115 | 16、38、104–114、135–139。两条链均扫描壳依赖，避免旧 includes 子串误判，保留两次校验。 |
| `packaging/scripts/stage-shell-deps.mjs` | 新增 1–155 | 42–70 用 Node 复制，替代 39–51 的 robocopy，保留 win32-x64、去除 PDB。85–144 覆盖旧 65、88、107 的扫描、传递依赖与过期包清理，并覆盖 .cjs。246–269 保留旧 130 起装配及 CLI。149、171、211 起补齐去重、归档头解析和原生文件落盘检查。 |
| `packaging/scripts/gen-notices.mjs` | 202–208 | 204–210 逐字相同。保留 `e17a39ce` 的递归列举与稳定标题。 |
| `packaging/THIRD-PARTY-NOTICES.md` | 3–80、150–161 | 3–153、216–227。69 条全保留，另含 interview 73 条。保留 Flint 的准确分层计数和四项壳依赖。 |
| `packaging/assets-src/document/THIRD-PARTY-NOTICES.md` | 同上 | 同上。两份同字节，现行生成两次与安装清单一致，见[声明证据](notices.md)与[逐行映射](wip-wheels.tsv)。 |
| `tools/integrity-hashes.txt` | 2691、8637、10172 | 5744、1417、8387。三条均不采纳，见下表及[完整对照](bytes.tsv)。 |

## 三条摘要分别追到哪里

对比冻结清单、草稿及 [52697442911 的 Windows 应用清单](../../windows/52697442911/payload.txt.gz)。两份旧清单同为 10,626 个路径，仅三条摘要不同。冻结文件从 `6f7aed19` 至本次合并原样保留。

| 路径 | 冻结 → 草稿 → Windows | 证据与处理 |
|---|---|---|
| `resources/app.asar` | 2454e1cc → d186d110 → e3fb083f | 前两份归档均缺实物，无法仅凭摘要认定内容。临时壳归档只验证装配，不能替代任何整包。 |
| `patent/client/patent-client.js` | 8e4e9983 → 43c58a3d → b0ffd120 | 冻结值精确命中 `3693cfb6^` 的 CRLF 形式，草稿命中 `3693cfb6` 与草稿的 Git 字节。经 `2627661c` 迁入 legal。当前 Windows 命中 `plugins/dsh-engine/legal/client/patent-page.js`，注册见同目录 index.js 第 1730、4045 行。功能迁移，非同字节改名。 |
| `docs/index.js` | cbe44e5b → f5de5417 → 101e48d6 | 前两值分别命中 `3693cfb6^` 和 `3693cfb6` 的 CRLF 形式。草稿树已含 `67f4c4d1` 的 #222 导出属性修复，草稿清单与其自身 Git 字节及全 CRLF 均不符。Windows 命中主线 `plugins/dsh-engine/docs/index.js`。 |

## 本轮实测

- Linux 临时检出编译 main、shared、preload，[原 P13-W183](w183.txt) 通过。真实打出仅含壳的 ASAR，读取归档头和内容，四包的版本、许可正文和锁定声明一致。三件 win32-x64 原生模块均解包且与来源一致，PDB 为零。参见[归档读取](asar.txt)和[来源回执](receipt.json)。未单独解开完整 Windows ASAR。
- 首行隔离由 `shell-source/src/main/index.ts:4` 引入，`user-data-boot.ts:27–35` 先选定数据目录。Windows [既有回执](../../windows/52697442911/gates.tsv)可查三次冷启及安装试用。本轮未重做默认档案异常写入取证。

## B10 逐物核实

[失败项](../../windows/52697442911/checks.json)中的八个名称对应[原件对照表](b10.tsv)。核实到来源的范围如下。许可门禁仍失败。

- 以两个 lock 中的 SHA-512 完整性值先核 npm 归档，再逐件对照安装清单。ical.js 2.2.1 共 70/70，含 MPL-2.0 正文。sharp-win32-x64 0.34.5 共 7/7，含 libvips DLL、README 和 Apache 正文。声明还有 LGPL-3.0-or-later，完整义务仍待核定。A4 另保留 OfficeCLI 旧要求。
- 三个 `runtime/dsh-shims/@deepseek-ai/` 适配包的 index.js 与 package.json 在两个目标位置共 12/12 匹配。源自 `c8d96fc8`，schemastery 另见 `4739753d`。均标 private，未声明 license。不能据包名或 private 推定再分发许可。
- Office Python 的 cffi、docxtpl、pytesseract 三套 dist-info 共 20/20，包括三份许可正文，docxtpl 的 SOURCE.md 指向 `1f143fbe`。MIT-0、LGPL-2.1-only、Apache License 2.0 仍按原扫描器判断。
- [原始目录比对失败](b10-failure.txt)单列。pytesseract 的两份 .py 相同，Git 另含两个 .pyc，Windows 未带。原工作流第 313 行用 repair，`packaging/scripts/gen-assets-manifest.mjs:159–186,212–224` 按锁定条目回填。既有 `packaging/hashes/assets.sha256:14150–14157` 列了 6 件元数据和 2 件源码，没有这两个缓存。缓存可从源码生成，无需补入。保留全目录相等断言和非零退出码。

## 复跑

从有完整历史及 shell-source 依赖的仓库根运行。先按 [声明复核](notices.md) 准备 unzipper。ASAR 指向已有 @electron/asar 4.3.2 包目录。最后一步使用含上述两个锁定 tarball 的 npm 缓存，预期报告原始目录差异。

```bash
set -euo pipefail
audit="$PWD/docs/handover/20261230/wip-closeout/191"
python3 "$audit/bytes.py" | cmp - "$audit/bytes.tsv"
python3 "$audit/compare.py"
scratch=$(mktemp -d)
git archive 3729575b shell-source/src shell-source/package.json shell-source/scripts/build-preload.mjs shell-source/tsconfig.node.json packaging/scripts/{b9x-repack,repack-lite,stage-shell-deps}.mjs probes/absorb-{run,suite,P13.suite}.mjs | tar -xf - -C "$scratch"
ln -s "$PWD/shell-source/node_modules" "$scratch/shell-source/node_modules"
(
  cd "$scratch/shell-source"
  node node_modules/typescript/bin/tsc -p tsconfig.node.json
  node scripts/build-preload.mjs
  cd ..
  mkdir -p packaging/out/{asar-src,app-dir/resources}
  cp -a shell-source/out packaging/out/asar-src/
  node packaging/scripts/stage-shell-deps.mjs
  glob=$(sed -n "s/^const UNPACK_GLOB = '\(.*\)';/\1/p" packaging/scripts/b9x-repack.mjs)
  target=packaging/out/app-dir/resources/app.asar
  node "$ASAR/bin/asar.mjs" pack packaging/out/asar-src "$target" --unpack-dir "$glob"
  node "$audit/read-asar.mjs" "$ASAR" "$target"
  node probes/absorb-run.mjs P13 P13-W183
)
python3 "$audit/b10.py" "$CACHE_ICAL" "$CACHE_SHARP"
```
