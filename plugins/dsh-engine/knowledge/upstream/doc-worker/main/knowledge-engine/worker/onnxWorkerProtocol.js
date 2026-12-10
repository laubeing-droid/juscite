/**
 * ONNX 推理子进程 RPC 协议（P05-W09 Node fork 版）。
 *
 * 背景：onnxruntime-node 在主进程创建会话时会走 BFC arena 的对齐分配路径，
 * 该路径一旦失败是 EXC_BREAKPOINT/SIGTRAP 硬崩，主进程无法捕获。
 * 因此把会话创建与推理整体放进子进程（原 Electron utilityProcess，
 * 本包改 node:child_process.fork），主进程只负责发请求、收结果；
 * 子进程崩溃时主进程存活并降级，不会带走整个应用。
 *
 * 消息形状保持不变：请求 {id,type,params}，响应 {id,ok:true,result} | {id,ok:false,error}。
 * 本分包（材料派生索引）新增 encode/dense 消息类型（同一次 forward 拉
 * dense_vecs+sparse_vecs 两个命名输出）；cancel 只做「排队标识」——
 * 活动 ORT 推理不承诺硬取消，取消调用者后迟到 response 由客户端丢弃。
 * 本分包不用的 image helper（toWorkerImageSource / aggregateOcrLines /
 * ONNX_WORKER_PDF_DEFAULT_SCALE，见 doc-worker 原件 onnxWorkerProtocol.js）
 * 保留在文件历史但不导出，本包任何模块都不导入。
 */
/** 子进程 serviceName（日志识别用；Node fork 下仅作标签） */
export const ONNX_WORKER_SERVICE_NAME = 'onnx-worker';
/**
 * 客户端侧错误码。定义在协议层（无 electron 依赖），
 * 上层模块可安心引用而不把任何宿主依赖拉进纯 node 测试。
 */
export const ONNX_WORKER_TIMEOUT_CODE = 'ONNX_WORKER_TIMEOUT';
export const ONNX_WORKER_UNAVAILABLE_CODE = 'ONNX_WORKER_UNAVAILABLE';
/** 取消只作用于调用者与排队项：排队中摘除、活动中丢弃迟到 response */
export const ONNX_REQUEST_CANCELLED_CODE = 'ONNX_REQUEST_CANCELLED';
/** PDF 页缺省渲染倍率（image helper 历史常量，本分包不导出使用） */
const ONNX_WORKER_PDF_DEFAULT_SCALE = 2.0;
/**
 * 把主进程侧图像来源归一化为协议消息。（image helper 历史函数，本分包不导出不导入）
 *
 * 产出的对象只含字符串与数字（buffer 分支除外，仅测试/兼容），
 * 序列化时不会复制整页图像——这是消除跨进程内存开销的关键。
 * 定义在协议层而非客户端，是为了让纯 Node 测试不必加载 electron。
 *
 * @returns null 表示调用方既没给来源也没给图像
 */
function toWorkerImageSource(source, image) {
    if (source) {
        if (source.kind === 'pdf-page') {
            return {
                kind: 'pdf-page',
                pdfPath: source.pdfPath,
                pageNumber: source.pageNumber,
                scale: source.scale ?? ONNX_WORKER_PDF_DEFAULT_SCALE
            };
        }
        return source;
    }
    return image ? { kind: 'buffer', image } : null;
}
/**
 * 聚合 SDK 的行分组为行级结果：同线 items 的 text 直接拼接（中文无空格），
 * box 取行内并集，confidence 取均值。（image helper 历史函数，本分包不导出不导入）
 */
function aggregateOcrLines(groups) {
    return groups
        .filter((items) => items.length > 0)
        .map((items) => {
        const x = Math.min(...items.map((it) => it.box.x));
        const y = Math.min(...items.map((it) => it.box.y));
        const right = Math.max(...items.map((it) => it.box.x + it.box.width));
        const bottom = Math.max(...items.map((it) => it.box.y + it.box.height));
        return {
            text: items.map((it) => it.text).join(''),
            box: { x, y, width: right - x, height: bottom - y },
            confidence: items.reduce((sum, it) => sum + it.confidence, 0) / items.length
        };
    });
}
