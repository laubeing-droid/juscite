# 案卷脚本沙箱来源

- `LICENSE.txt` 为 Mike 72266139d777539ca8404b815402b87b19760d92 的根许可原件。借鉴 `backend/src/modules/chat/engine/tools/scriptTool.ts` 的预算、串行调用、取消、队列收敛与结果封装。移植位置为 `runtime/src/tools/script-tool.ts`。
- `pi-codemode-LICENSE.txt` 来自 Earendil Pi v1.5.2。固定 npm `@earendil-works/pi-codemode@1.5.2` 分发时保留 `dist/runtime/worker.js`，npm 包本身未附许可正文。
- `quickjs-wasi-LICENSE.txt` 为 npm `quickjs-wasi@3.6.2` 原件。固定包携带 `quickjs.wasm`，脚本运行只使用这一内核。对应源码为 vercel-labs/quickjs-wasi 5a7a0eeda87c99542f8cf3095b6d61ecfa755977。
- `quickjs-ng-LICENSE.txt` 为上述 QuickJS-WASI 源码锁定的内核提交 6d46d07d04041b40f4f49eaa7fdebe44c314c699 的原件。`wasi-sdk-LICENSE.txt` 为其 Makefile 使用的 WASI SDK 32 原件。
- npm 原包携带的可选扩展包括 Ada URL 和 Mbed TLS，脚本入口不加载扩展。`ada-LICENSE.txt` 为 Ada URL v3.4.3 的 MIT 文本。`mbedtls-LICENSE.txt` 为 QuickJS-WASI 同提交的 `extensions/crypto/mbedtls/LICENSE` 原件。
