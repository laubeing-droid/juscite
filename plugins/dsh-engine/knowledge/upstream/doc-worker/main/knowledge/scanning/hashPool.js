/**
 * 哈希计算 Worker 线程池
 *
 * 将 computeFileHash（全文件 SHA256）卸载到 worker_threads，
 * 主进程绝不读取大文件，防止 I/O 阻塞事件循环。
 *
 * 使用方：启动扫描（startupScanner）、文件监听（fileWatcher）、
 * 索引调度（jobScheduler）、备份与恢复校验（backupService）。
 *
 * 设计：
 * - 懒初始化，首次 submit 时创建 worker
 * - 池大小 = CPU 核心数 - 1（至少 1）
 * - 每个 worker 串行处理，通过 Promise 队列实现背压
 * - 定期回收 worker（每 200 个任务），防止内存泄漏
 */
import { Worker } from 'worker_threads';
import { cpus } from 'os';
// ---------------------------------------------------------------------------
// Worker 内联代码（CJS，避免 electron-vite 打包问题）
//
// CAP-3：必须用固定块流式读取。readFile 会把整份文件读进内存，
// 并发数等于池大小时峰值就是「文件大小 × 并发数」。
// 这里只逐块喂给 hash，峰值内存 ≈ 块大小 × 并发数，与文件大小无关。
// ---------------------------------------------------------------------------
const WORKER_CODE = `
const { parentPort } = require('worker_threads')
const { createHash } = require('crypto')
const { createReadStream } = require('fs')

const CHUNK_SIZE = 1024 * 1024

parentPort.on('message', async ({ filePath, id }) => {
  try {
    const hash = createHash('sha256')
    const stream = createReadStream(filePath, { highWaterMark: CHUNK_SIZE })
    for await (const chunk of stream) {
      hash.update(chunk)
    }
    parentPort.postMessage({ id, hash: hash.digest('hex') })
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error)
    parentPort.postMessage({ id, error: errMsg })
  }
})
`;
// ---------------------------------------------------------------------------
// 池实现
// ---------------------------------------------------------------------------
const MAX_JOBS_PER_WORKER = 200;
const cpuCount = cpus().length;
const DEFAULT_POOL_SIZE = Math.max(1, cpuCount - 1);
class HashPool {
    slots = [];
    queue = [];
    nextId = 0;
    terminated = false;
    poolSize;
    constructor(poolSize = DEFAULT_POOL_SIZE) {
        this.poolSize = poolSize;
    }
    /** 提交哈希计算任务，返回 Promise */
    submit(filePath) {
        if (this.terminated) {
            return Promise.reject(new Error('哈希线程池已终止'));
        }
        return new Promise((resolve, reject) => {
            const job = {
                id: this.nextId++,
                filePath,
                resolve,
                reject
            };
            this.queue.push(job);
            this.flush();
        });
    }
    /** 终止所有 worker */
    async terminate() {
        this.terminated = true;
        // 拒绝所有排队任务
        for (const job of this.queue) {
            job.reject(new Error('哈希线程池已终止'));
        }
        this.queue = [];
        // PATCH: 先终止 worker（触发 exit），再清理监听，避免 in-flight job Promise 挂起
        const terminations = this.slots.map((slot) => {
            // 在移除监听前，给 worker 一个短窗口处理 pending 消息
            // worker.terminate() 返回的 Promise 在 worker 退出后 resolve
            return slot.worker.terminate();
        });
        await Promise.allSettled(terminations);
        // 清理所有残留监听
        for (const slot of this.slots) {
            slot.worker.removeAllListeners();
        }
        this.slots = [];
    }
    // -----------------------------------------------------------------------
    // 内部
    // -----------------------------------------------------------------------
    flush() {
        while (this.queue.length > 0) {
            const slot = this.getIdleSlot();
            if (!slot)
                break;
            const job = this.queue.shift();
            this.dispatch(slot, job);
        }
    }
    getIdleSlot() {
        // 先找空闲的
        const idle = this.slots.find((s) => !s.busy);
        if (idle)
            return idle;
        // 池未满则创建新的
        if (this.slots.length < this.poolSize) {
            const worker = this.createWorker();
            const slot = { worker, busy: false, jobCount: 0 };
            this.slots.push(slot);
            return slot;
        }
        return null;
    }
    createWorker() {
        return new Worker(WORKER_CODE, { eval: true });
    }
    dispatch(slot, job) {
        slot.busy = true;
        slot.jobCount++;
        const worker = slot.worker;
        // 每个 job 都会挂 message / error / exit 三个监听器，结束时必须成对摘除。
        // 只摘 message 会让另外两个随提交次数线性累积（2000 次提交实测已触发
        // MaxListenersExceededWarning，长时间运行后监听器数量只增不减）。
        const detach = () => {
            worker.off('message', onMessage);
            worker.off('error', onError);
            worker.off('exit', onExit);
        };
        const onMessage = (msg) => {
            if (msg.id !== job.id)
                return;
            detach();
            slot.busy = false;
            // 定期回收 worker
            if (slot.jobCount >= MAX_JOBS_PER_WORKER) {
                void worker.terminate();
                const idx = this.slots.indexOf(slot);
                if (idx >= 0)
                    this.slots.splice(idx, 1);
            }
            if (msg.error) {
                job.reject(new Error(msg.error));
            }
            else if (msg.hash) {
                job.resolve(msg.hash);
            }
            else {
                job.reject(new Error('Worker 返回空结果'));
            }
            this.flush();
        };
        const onError = (err) => {
            detach();
            slot.busy = false;
            job.reject(err instanceof Error ? err : new Error(String(err)));
            this.flush();
        };
        // 监听 worker 异常退出（OOM / SIGKILL / terminate），防止僵尸 slot。
        // 能走到这里说明本 job 尚未结束（结束时会先 detach），因此任何退出都算失败——
        // 否则退出码为 0 时 job 永不 settle，整条 flush 队列会卡死。
        const onExit = (code) => {
            detach();
            slot.busy = false;
            const idx = this.slots.indexOf(slot);
            if (idx >= 0)
                this.slots.splice(idx, 1);
            job.reject(new Error(`Worker 已退出，退出码: ${code}`));
            this.flush();
        };
        worker.on('message', onMessage);
        worker.on('error', onError);
        worker.on('exit', onExit);
        worker.postMessage({ filePath: job.filePath, id: job.id });
    }
}
// ---------------------------------------------------------------------------
// 全局单例
// ---------------------------------------------------------------------------
let globalPool = null;
export function getHashPool() {
    if (!globalPool) {
        globalPool = new HashPool();
    }
    return globalPool;
}
export async function terminateHashPool() {
    if (globalPool) {
        await globalPool.terminate();
        globalPool = null;
    }
}
