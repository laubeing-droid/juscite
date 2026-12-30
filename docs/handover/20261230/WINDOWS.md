# Windows 安装回执与主线核对方法

本页为首轮归档。后续主线验出上传超限时偶发断连，请使用[最新修复版及验收记录](MAIN.md)。

送验源码为 [382b06e3fb7f3d07132a160c9f7c0bb078be3d65](https://github.com/laubeing-droid/juscite/commit/382b06e3fb7f3d07132a160c9f7c0bb078be3d65)，[作业 52681491674](https://github.com/laubeing-droid/juscite/actions/runs/52681491674) 整体失败。后续收集回执只改交接材料和工作流。默认分支的推送会在最终提交再次运行完整流程，结果须按该提交另行查询。

| 实测 | 结论 |
|---|---|
| [原探针及新增项目](windows/52681491674/probes.tsv) | 72 PASS，0 FAIL，2 ENV_LIMIT。B9 缺原始内部文档，富文本复制 38 项中 34 项通过，Word/WPS 全文与选段四项均为 REGDB_E_CLASSNOTREG |
| [打包与安装](windows/52681491674/gates.tsv) | 25 PASS，2 FAIL，1 NOT_RUN。冻结基线与 B10 保持失败，缺真实上一版安装器 |
| [独立参考](windows/52681491674/reference.json)和[打包产物](windows/52681491674/candidate.json) | 两个 Windows runner 各自构建。73,570 项，零缺失、零错配、零多余。ZIP 展开后逐件核对通过。全量清单 SHA-256 为 `49c7f598535429966f77ff3832dea4b0fb4f1859b7ee71fb09b520b3524f7c5d` |
| [安装与重装核对](windows/52681491674/checks.json) | 冷启动三次 4.9、4.7、4.7 秒，appdataLeak 均为零。静默安装 524.3 秒，同版覆盖及冷启 549.1 秒。两次比对安装文件均为三类零差异，NSIS 自产卸载器单列摘要。卸载退出 0，安装目录剩余 0。未验证所有用户侧留存或真实跨版升级 |
| 律师工作流程 | 在独立配置打开工作区，读合成合同正文与表格，智能录入并建案，核对金额和 23 个节点。通过应用接口编辑、保存并导出 DOCX。退出进程 5036 后由 2532 重开，核对案件、原材料、意见和第 4 版恢复。两进程均正常退出，重读交付文件 1,831 字节，SHA-256 为 `77849fadbc573de1388139a8644589e4dd5f9852aaa169fa86dba89da21a0bf4`。未使用私人案卷或外部模型 |
| [业务界面与输出](windows/52681491674/business.json) | 76 项业务、6 项 #165、12 项增补共 94 项通过，未运行 0。44 个计算方法逐项读取 XLSX，#126 原件缺口另计。重开和同意状态通过 |
| 注册迁移及速度 | 旧 14 域配置迁移到 9 个内置域通过。独立开发池 8 项通过，9 启动，0 失败，0 跳过，池内耗时 35,864 ms。安装版另装配脱敏插件，按启用清单核对，两次各 10 个启动，4,306 与 3,405 ms。两种路径的计时对象不同。Windows gates-five 线程探针 4 秒，Linux 单独三轮 66 项分别 6,477、5,938、5,895 ms。未据此认定有性能提升 |
| 安装隐私与 B10 | 安装后规则 16/16。B10 的 A2、A4、A5、A6 失败，详见 checks.json。实测涉及 ical.js 的 MPL-2.0、sharp Windows 包的 LGPL 组合、三个 shim 无声明，及 cffi、docxtpl、pytesseract 许可与严格清单不匹配。A4 在当前清单处先失败，后续另有旧 OfficeCLI 要求。13 个 npm 报告节点逐路径命中对应锁内的安装清单字节，不能以顶层两项替代。详见[安全与许可](README.md) |

## 旧期待与本次实物

- [冻结清单差异](windows/52681491674/audit/frozen.tsv)采用原六项与三棵目录。实物该范围共 10,946 件。旧路径交集 6,921，缺失 3,705，内容错配 2,586，新增 4,025，合计 10,316 条。原始失败与重生自检分开，旧清单未更新。
- [原始 9,932 条差异的去向](windows/52681491674/audit/original-9932.tsv)中，3,387 条保留旧冻结字节，6,145 条匹配原 CI 的实测字节，389 条对应后续变更，11 条无现役目标。按事件核对，不能当独立文件数相加。材料库 43 件、研究 26 件、视频 6 件均保留原观测字节。22,971 条资产锁对应 22,919 个目标路径，逐件通过。
- [对上轮 2883c6f5 安装件](windows/52681491674/audit/from-2883c6f5.tsv)有 433 项内容变化、131 条新增和 1 条缺失。缺失是 Tiptap 新包不再携带的旧 src/utilities/markdown/attributeUtils.ts，替换包已带 parseAttributes.ts、parseShortcodeAttributes.ts 等。新增集中于 Tiptap、知识组件及工作器上游署名。另逐字节核对[工作器、两份原始许可证和路径检查](windows/52681491674/worker.txt)。

## 内部试装与复核

[加密试装件 18216321450](https://github.com/laubeing-droid/juscite/actions/runs/52681491674/artifacts/18216321450) 在 GitHub Actions 保留至 2027-01-13 06:01 UTC。GitHub 登录后解开外层 ZIP，核对 Juscite-test.7z 摘要，使用另交的口令解密。下载件含本次实测的 Juscite-Setup-0.9.0-x64.exe，1,928,651,167 字节，Authenticode 状态 NotSigned。不要绕过系统保护。仅用于受控隔离试装，不得对外分发或放入真实敏感材料。原文件摘要见 [seal.json](windows/52681491674/seal.json)。云机直接读取 Actions 附件受网络限制，在同仓独立[归档作业](https://github.com/laubeing-droid/juscite/actions/runs/52691391130)重新下载密文核对 SHA-256，并重读两次安装清单和 DOCX 字节。没有声称在 Linux 上另装了 Windows 软件。

```powershell
Get-FileHash .\Juscite-test.7z -Algorithm SHA256
Get-FileHash .\Juscite-Setup-0.9.0-x64.exe -Algorithm SHA256
```

从包含回执的完整检出执行下列命令。reconcile.py 读取已合入的旧提交，缺少 Git 历史的浅克隆不足以复现。安装许可检查仅从已锁定且 SRI 相符的缓存读取上游包。未缓存时会列为路径证据，不能判作独立字节核准。

```bash
set -eu
d=docs/handover/20261230
w=$d/windows/52681491674
sha=382b06e3fb7f3d07132a160c9f7c0bb078be3d65
out=$(mktemp -d)
gzip -dc "$w/payload.txt.gz" > "$out/payload.txt"
sha256sum "$out/payload.txt" tools/integrity-hashes.txt
python3 "$d/windows/reconcile.py" "$w" "$out/diff"
diff -qr "$w/audit" "$out/diff"
python3 "$d/windows/audit-worker.py" "$w" "$sha"
python3 "$d/licenses/check_redistribution.py" "$out/payload.txt" "$out/lic" --revision "$sha" --npm-cache "$(npm config get cache)"
python3 "$d/security/installed.py" "$out/lic/npm.tsv"
python3 tools/test_windows_payload.py -v
node --test runtime/tests/*.test.mjs
node probes/probe-b10-security.mjs
node probes/probe-b2-a4-threadops.mjs
eng=packaging/assets-src/anonymizer-runtime node "$d/local/conflict.mjs"
node "$d/local/current-scope.mjs" "$PWD/packaging/assets-src/anonymizer-runtime"
```

在安装好已锁依赖并构建运行时后执行 Node 探针。独立 Windows 复跑可用 `gh workflow run win-gates.yml --ref main -f tier=all`，先核对该分支仍指向待测提交。推送主线本身会跑全套，不要重复派发。默认不上传安装器，只有默认分支手动全量验收显式提供公钥时才允许生成加密试装件。
