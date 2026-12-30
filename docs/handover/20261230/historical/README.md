# 冻结清单中三件旧文件的取证复验

2026-12-30 UTC。复核交接记录 `WINDOWS-CANDIDATE-2883C6F5.md` 第 64 行。两份脚本已逐字节复现，旧 `app.asar` 仍无原件。三件在两次 Windows 验收中的实际散列都与旧值不同，原失败保留。未写入清单、修改产品、改口径或将历史文件放回候选。

## 两件脚本

- **政策资料**。将 `d4046d6f` 的 `plugins/dsh-engine/legal/reference-materials.js` 按 CRLF 检出，散列与上期 `6602e448` 清单的 `66bf6d54…` 完全一致。`ca4f43af` 的唯一改动在第 14 行后插入 4 行 `source_navigation` 处理。把 Git 差异中的 4 行原样插入上期字节，得到 2,911 字节，41 个 CRLF、4 个 LF，精确命中 `6f7aed19` 清单的 `d1ec27fa…`。转成纯 LF 的内容等于该提交源码。随后 `65631e59` 改了错误处理及查询实现，`50054ba2` 补了两个旧 ID 的兼容映射。两次 Windows 实测分别匹配各自 Git 源码，存在真实改动。
- **帧提示词**。`workspace/video/ORIGIN.json` 标记来源为圆周律 DocRef 1.3.7。最早入库的 `aea0c386` 已是 JS，至 `2883c6f5` 该文件的 Git 字节未变。将这份可直接作为 TS 输入的 JS 按 CRLF 写入临时目录，用 `6f7aed19` 的 runtime 锁文件校验 TypeScript 5.9.3 包，实际运行 `tsc --target ES2022 --module ESNext --newLine lf`。两个模板字符串内共 115 个换行保持 CRLF，其余 38 个为 LF。产物 15,058 字节，精确命中 `5905d1e5…`。两次 Windows 均为源码 LF 版本。
- 两件都做过纯 LF 与全 CRLF 对照，均不命中。复验确定了字节排列及可重现的来源路径。原作者所用编辑器、上游原始 TS 与当时确切编译命令没有独立记录。
- 在临时目录用复现字节执行原 `6f7aed19` 的帧提示词测试，8 项全过。两个导出字符串与旧 Git 版逐值相等。政策 JSON 也先核准旧散列，再验证三份资料、63 个段落和导航拒读正文的 404，共 67 次。以上只涵盖两个历史模块。

## 旧归档仍缺原件

`5f5b0499..6f7aed19` 的 packaging、runtime、plugins、shell-source 目录无 Git 差异。`70e731c0` 记录 `gate.ps1` 的分发物实测，`6f7aed19` 随后提交 10,626 条清单。清单原始 SHA-256 为 `16de1967a78fac3290bf14b01369264ae5caa0c57f95ac11f513f33dac3c649f`，在 `7fde0b33`、`2883c6f5`、`cf1970d1` 中逐字节一致。

历史 `tools/gate.ps1` 第 261 行要求已有 `packaging/out/asar-src/package.json`。`packaging/scripts/b9x-repack.mjs` 第 103 行将整个暂存目录打入 `b9x-app.asar`，第 129 行写入 `app-dir/resources/app.asar`。`packaging/out/` 由 Git 忽略。`verify.ps1` 当时只列 6 个固定文件和 3 个目录，缺少完整暂存树与归档头。举例而言，旧清单有 `zh_CN-huayan-medium.onnx`，其 63,201,294 字节与 `de97f38e^` 一致，`6f7aed19` 已无该文件。

受控实验按历史 `UNPACK_GLOB` 调用 `@electron/asar@4.3.2`。只放上述两个脚本，解包字节均等于输入，归档头含两项的 `unpacked=true`、长度与完整 SHA-256。仅将换行统一成 LF，就得到两个不同的 896 字节归档。此实验说明外置文件也影响归档头，无法据此断定完整归档的全部差异。

截至 03:31 UTC，对远端 8 个分支可达的 1,168 个提交、42,632 个唯一 Git 文件对象逐件查验，未见能直接匹配旧归档、安装包、ZIP 或两件脚本的对象和 LFS 指针。GitHub Releases 与 tags 均为 0。API 可见 95 次运行，最早为 12 月 28 日，无上述三个构建相关提交的运行。96 件 Actions 工件中最大 7,060,659 字节，元数据只见日志、候选及参考清单、比较结果。查询范围不含已过期不可见工件、第三方私有存储、嵌套压缩成员或原机目录。

## 复跑

从仓库根目录执行，先设 `audit` 为本目录的绝对路径。实跑环境为 Linux、Python 3.12.14、Node 24.22.3。需要 `refs.txt` 列出的 8 个提交及其历史，包括两个 audit 分支。两次独立临时目录复跑的输出一致。`replay.txt` 末表依次取自冻结清单、`b9baef3e` 的 52535576924 失败逐项表、`8dbee73c` 的 52612841899 实物清单。`scan-history.txt` 保存全历史扫描回执和两个旧分发物的完整散列。

```bash
git fetch origin 'refs/heads/*:refs/remotes/origin/*'
tmp=$(mktemp -d)
npm pack --ignore-scripts --pack-destination "$tmp" typescript@5.9.3
npm install --prefix "$tmp" --ignore-scripts --no-audit --no-fund --no-save @electron/asar@4.3.2
python3 "$audit/replay.py" "$tmp/typescript-5.9.3.tgz" "$tmp/node_modules/@electron/asar"
python3 "$audit/scan-history.py"
gh api --paginate 'repos/laubeing-droid/juscite/actions/runs?per_page=100' --jq '.workflow_runs[] | [.created_at,.head_sha] | @tsv'
gh api --paginate 'repos/laubeing-droid/juscite/actions/artifacts?per_page=100' --jq '.artifacts[] | [.name,.size_in_bytes] | @tsv'
```

旧归档须取回原构建机的 `packaging/out/app-dir/resources/app.asar`、`packaging/out/b9x-app.asar` 或同次 `packaging/out/dist/Juscite-0.9.0-win-x64.zip`。ZIP 先验 `scan-history.txt` 中的 `d014c5be…`，再读取根下 `resources/app.asar`。仅当该文件散列等于 `2454e1cc10f5c8e5f06b1806ccb747e3cb32002bb2ce894be0c52fa96eee22ba` 才能作为旧原件，随后核对归档内文件及外置成员的路径、长度和完整性字段。旧分发物同为 0.9.0，不能据此认作 N-1。
