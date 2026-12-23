// ONNX worker 的 Node IPC 入口（P05-W09 新建，按 fixed_contract.worker_entry）。
// 不 import electron/parentPort/OCR；取消的排队 id 在进入 server.handle 前跳过；
// 活动 ORT 推理结果由调用方丢弃（无假硬取消声明）。
import { OnnxWorkerServer } from './onnxWorkerServer.js';
const server = new OnnxWorkerServer();
/** 已取消的排队请求 id：client 侧 abort 后在本地登记，这里跳过不再投递 */
const cancelledRequestIds = new Set();
let queue = Promise.resolve();
process.on('message', (request) => {
    if (request && request.cancelled) {
        cancelledRequestIds.add(request.id);
        return;
    }
    queue = queue.then(async () => {
        if (cancelledRequestIds.has(request.id)) {
            cancelledRequestIds.delete(request.id);
            return;
        }
        try {
            const result = await server.handle(request);
            process.send?.({ id: request.id, ok: true, result });
        }
        catch (error) {
            process.send?.({ id: request.id, ok: false, error: { message: error.message, code: error.code } });
        }
    });
});
process.on('disconnect', () => {
    void server.dispose().finally(() => process.exit(0));
});
