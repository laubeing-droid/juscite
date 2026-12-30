# 大文档上传修复与最新 Windows 试装

当前内部试装件以 [13ebeb39](https://github.com/laubeing-droid/juscite/commit/13ebeb39f18c65838a8833eba987055438dca99b) 构建。[首次主线](windows/52692130312/ci.txt)的错误证据和[前一候选](WINDOWS.md)继续保留。请勿使用前一候选代替本次复验。

## 首次主线发现的产品故障

[59ba71be 的 Windows 作业](https://github.com/laubeing-droid/juscite/actions/runs/52692130312)与 382b06e3 的安装清单完全一致，但 P10-W206 [报告 fetch failed](windows/52692130312/diagnostic.txt)。在本机原探针中通过 Node 诊断通道观察到前两个 POST 返回 200，第三个 POST 为 27,966,125 字节，超限 1 字节，客户端写入报 EPIPE。另用独立服务器线程和真实 HTTP 请求复现。Windows 日志只记了 fetch failed，EPIPE 是本地实际观察到的底层错误。

按 Content-Length 提前拒绝时客户端还在上传。立即关闭 TCP 连接有时会让客户端读不到 413。修复位于 runtime/src/server/http-security.ts。对明确长度且连接要关闭的 413，先发出含长度的完整错误响应，剩余上传流只丢弃、不缓冲、不传给解析器。上传结束或连接关闭即清理，另有一秒硬截止。未修改 20 MiB 文档解析上限、base64 换算、通用 8 MiB 限制、传输编码限制、空闲超时和原探针。

- [修前诊断](windows/52692130312/w206trace.txt)及[修复后诊断](windows/52692130312/w206trace-after.txt)可对照。[原 P10-W206](windows/52692130312/w206-original-three.txt)连续三次通过，原 P10-W06 通过。首个输入进入解析阶段并返回文本过长的拆分提示。第二个正好在传输上限，作业按解析层上限拒绝。第三个收到 413 body_too_large。
- [新回归修前失败](windows/52692130312/w206worker-before.txt)，[修后通过](windows/52692130312/w206worker-after.txt)。运行时原测试和新增测试合计 20 项通过，另复验本地服务安全 30 项。
- 在准备好的源码根执行 `npm --prefix runtime run build`，随后运行 `node --test runtime/tests/*.test.mjs`、`node probes/absorb-run.mjs P10 P10-W06 P10-W206`。复查网络事件时用 `node --import ./docs/handover/20261230/windows/52692130312/w206trace.mjs probes/absorb-run.mjs P10 P10-W206`。诊断只观察请求路径、长度和响应或错误类别。

## 修复版原生验收

[52697442911](https://github.com/laubeing-droid/juscite/actions/runs/52697442911) 完整重建并安装。整体仍为失败，详见[分项](windows/52697442911/gates.tsv)和[功能](windows/52697442911/probes.tsv)。

- 功能/UI 72 PASS、0 FAIL、2 ENV_LIMIT。原 P10-W206 通过。原线程探针 4 秒，独立九域启动 36,900 ms，8 项通过。已安装版两次按启用清单各启动 10 个插件，含另配脱敏插件，耗时 2,623 和 2,258 ms。
- 打包 25 PASS、2 FAIL、1 NOT_RUN。两份 Windows 构建各 73,570 个文件，独立核对、ZIP、安装和覆盖三类差异全零。冷启动 4.9、4.7、4.6 秒。安装 389.2 秒，覆盖及冷启 417.3 秒，静默卸载后安装目录剩余 0。未证明真实 N-1 升级。
- [安装后业务验收](windows/52697442911/business.json)仍有 94 项通过、44 种计算方法。合成律师流程中进程 8592 退出，5768 重开，恢复同案文书第 4 版，成果 DOCX 共 1,831 字节，摘要与前轮相同。详见[安装及失败回执](windows/52697442911/checks.json)。
- [与上一候选的全树差异](windows/52697442911/from-382b06e3.tsv)仅三项内容变化，无增删。新 dist/server/http-security.js 命中本地独立编译结果。使用该模块的 boot/serve-entry.js 由 packaging/scripts/bundle-runtime-cli.mjs 生成，外置文件完整性字段也进入 app.asar 头。其余 73,567 件字节一致。未将旧期待改写为当前散列。
- 冻结清单仍有 3,705 缺失、2,586 错配、4,025 新增，共 10,316 条。[逐路径表](windows/52697442911/audit/)在单独压缩文件里，包含原始 9,932 条差异的当前去向。[复核结果](windows/52697442911/reconciliation.txt)显示 22,971 条锁定资产全命中。B10 仍为 A2、A4、A5、A6 失败。[本轮许可复核](windows/52697442911/licenses.json)与上一轮四张逐件表相同。正式发版阻断、未验证范围和 #126、B9、COM、N-1 的复验方法见[总报告](README.md)。

## 试装件

[仅限内部的加密附件 18220204465](https://github.com/laubeing-droid/juscite/actions/runs/52697442911/artifacts/18220204465) 保留至 2027-01-13 07:39 UTC。登录 GitHub 后解开 ZIP，在本机用单独交付的口令解开 7z。**未签名。仅在隔离环境中用合成材料试装，不得公开分发。** [独立归档作业](https://github.com/laubeing-droid/juscite/actions/runs/52705004902)重取密文和原始回执，核准摘要并另行核对安装结果。密码、案件原件和凭据均不在仓库。

| 对象 | SHA-256 |
|---|---|
| Juscite-test.7z | `b36570a6c74c2b5d64686a04e4743514a2a2702d28799bf829fffa682edbd837` |
| Juscite-Setup-0.9.0-x64.exe，1,928,651,418 字节 | `0dd0edcf64c5dba63e60786b65c3465eac39a6c8b651b6fc912411462a2fdf71` |
| 应用文件清单 | `dd7098db678f4921668890213db28eeb95c1e82736279e0ee0719c8de57f8089` |

最后一次快进会在准确的 main 提交再次测试，安装器与文件清单的摘要各自独立。对照上述清单摘要核实载荷是否相同，不能据此断言 NSIS 外壳字节相同。完整历史检出后可离线重算逐件表。

```bash
set -euo pipefail
d=docs/handover/20261230
w=$d/windows/52697442911
out=$(mktemp -d)
python3 "$d/windows/reconcile.py" "$w" "$out/diff"
for file in "$out/diff/"*.tsv; do
  gzip -dc "$w/audit/$(basename "$file").gz" | cmp - "$file"
done
gzip -dc "$w/payload.txt.gz" | sha256sum
python3 "$d/windows/audit-worker.py" "$w" 13ebeb39f18c65838a8833eba987055438dca99b
```
