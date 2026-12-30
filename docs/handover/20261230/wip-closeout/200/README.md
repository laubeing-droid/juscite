# #200 壳请求长度及 #206 大文档上限

[原票 #200](https://github.com/laubeing-droid/juscite/issues/200) 旧提交 `671f7454eb0eef642041769edabeaa21d0a86703` 仅动 `shell-source/src/main/runtime-client.ts:196–203`。它按 Buffer.byteLength 写 content-length，但直接展开原 headers 会留下 Transfer-Encoding 等冲突头。保留主线 `467ad59c` 起的实现和后续拆分。回移该片段会重复处理请求头。旧提交作为合并父提交保留。

| 主线位置 | 实际约束 |
|---|---|
| `shell-source/src/main/runtime-client.ts:13–15,318–324`、同目录 `runtime-http.ts:144–177` | 已转给 sendRuntimeHttpRequest，只有 GET、HEAD、OPTIONS 且无 signal 时可重试。 |
| `runtime-http.ts:38–68,95–96` | 有体时清除任意大小写的旧长度及传输编码，字符串只做一次 UTF-8 编码，Buffer 按原字节送出。长度和 req.end 共用同一缓冲。 |
| `runtime/src/server/http-server.ts:69–81,149–151`、同目录 `router.ts:200–207,264–272` | 通用窄档 8 MiB，文档回执 2 MiB，只有 intake/document-text POST 按原件 20 MiB 的 base64 加 4,096 字节计算，共 27,966,124 字节。仍禁分块传输，空闲超时 30 秒。 |
| `runtime/src/server/http-security.ts:27–47` | [#206](https://github.com/laubeing-droid/juscite/issues/206) 的 `13ebeb39` 保留。对明确长度且须关闭连接的 413 先回完整响应，只丢弃在途字节，最长一秒。保留[修前记录](../../windows/52692130312/diagnostic.txt)。 |

## 本轮回执

- 原 P13-W184 [第一轮](w184-1.txt)、[第二轮](w184-2.txt)、[第三轮](w184-3.txt)均通过。实时编译，2 KB 至 2.64 MB 及 UTF-8、空体、大小写、Buffer、PUT、PATCH、GET 与直连同判。刻意发送 chunked 仍为 413。
- [原 P10-W206](w206.txt) 成功。首个请求 200 后解析层提示文字过长，正好到传输上限时受理后仍受解析上限约束，超出 1 字节得到 413。前两个结果只证明送达解析层。[独立线程测试](limit.txt) 2/2。
- [新增本地取证](200-live.txt) 用主线编译的壳 HTTP 客户端直接连临时 loopback 运行时。三次提交同一合成 DOCX 的不同文件名，核实三个不同作业完成，正文与表格文字都在。再发 3 次 27,966,125 字节，3 次收到 413 和 body_too_large，零 EPIPE。未声称三次操作 Windows UI。原生安装试用见[上次回执](../../MAIN.md)。

## 复跑

在一次性工作副本根目录运行，准备项目已有依赖和 runtime/dist。脚本只使用合成材料，运行时绑定 127.0.0.1，临时用户目录。客户端测试需要仓库根路径作为当前目录。

```bash
set -euo pipefail
export JUSCITE_SKIP_LOCAL_ENV=1
d=docs/handover/20261230/wip-closeout/200
out=$(mktemp -d)
node shell-source/node_modules/typescript/bin/tsc -p shell-source/tsconfig.node.json --outDir "$out"
for i in 1 2 3; do node probes/absorb-run.mjs P13 P13-W184; done
node --test runtime/tests/http-body-limit.test.mjs
node probes/absorb-run.mjs P10 P10-W206
node "$d/live-200.mjs" "$out"
```
