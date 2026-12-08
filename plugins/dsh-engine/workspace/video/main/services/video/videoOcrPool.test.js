/**
 * 视频拆解 OCR 双路进程池测试（spec-录屏转聊天台账 CAP-11）
 *
 * 全部用假客户端与假识别函数：真 worker 要 fork Electron utilityProcess、加载两套 ONNX 模型，
 * 既跑不进 `node --test`，也断言不了「谁先被 fork」这类时序事实。
 *
 * 覆盖池的全部约定：懒启动第二路、两路真并行、内存水位退役、单路崩溃退役、
 * 两路全退役抛错、预热失败退回单路、连续超时熔断重建、dispose 幂等且每个客户端只释放一次。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createVideoOcrPool, NoOcrLaneAvailableError } from './videoOcrPool.js';
const MB = 1024 * 1024;
/** 假 lane 客户端：只关心「预热/状态/释放」三件事，推理方法一律不用 */
class FakeLaneClient {
    label;
    warmupError;
    status = 'uninitialized';
    disposeCount = 0;
    warmupCount = 0;
    constructor(label, warmupError) {
        this.label = label;
        this.warmupError = warmupError;
    }
    async initialize() {
        this.warmupCount += 1;
        if (this.warmupError)
            throw new Error(this.warmupError);
        this.status = 'ready';
    }
    async warmupOcrSession() {
        await this.initialize();
    }
    getStatus() {
        return {
            status: this.status,
            onnxRuntimeVersion: null,
            availableModels: [],
            degradedCapabilities: []
        };
    }
    async dispose() {
        this.disposeCount += 1;
        this.status = 'uninitialized';
    }
    async runSparse() {
        throw new Error('测试不使用稀疏编码');
    }
    async classifyOrientation() {
        throw new Error('测试不使用方向分类');
    }
    async recognizeImage() {
        throw new Error('测试直接走注入的识别函数');
    }
}
/** 池只认 OnnxInferenceApi 口径；测试靠假客户端的 label 断言「这一帧派给了哪一路」 */
function laneLabel(client) {
    return client.label;
}
function createHarness(options = {}) {
    const clients = [];
    const dispatched = [];
    let freeMem = options.freeMemBytes ?? 16_000 * MB;
    const recognizeFrame = options.recognizeFrame ?? (async (framePath) => ({ ok: true, lines: [framePath] }));
    const pool = createVideoOcrPool({
        lanes: options.lanes ?? 2,
        clientFactory: () => {
            const index = clients.length + 1;
            const client = new FakeLaneClient(`lane${index}`, index === 2 ? options.lane2WarmupError : undefined);
            clients.push(client);
            return client;
        },
        // 派发记录收在这里：每条用例都不必自己再记一遍
        recognizeFrame: (framePath, recognizeOptions) => {
            dispatched.push(laneLabel(recognizeOptions.client));
            return recognizeFrame(framePath, recognizeOptions);
        },
        freeMemBytes: () => freeMem,
        onWarn: () => undefined
    });
    return {
        pool,
        clients,
        dispatched,
        setFreeMem: (bytes) => {
            freeMem = bytes;
        }
    };
}
/**
 * 等第二路**在池里**就绪：lane2 是懒启动的，只能靠轮询把这一刻等到。
 * 不能只等假客户端的 status——池的 `lane.ready` 比它晚几个微任务置位，
 * 早了会让「两路并行」用例全部派到 lane1（曾经真的踩过）。
 */
async function waitForLane2(harness) {
    for (let i = 0; i < 200; i += 1) {
        if (harness.pool.getStats().readyOrdinals.includes(2))
            return;
        await new Promise((resolve) => setTimeout(resolve, 1));
    }
    throw new Error('第二路没有在预期时间内就绪');
}
describe('createVideoOcrPool · 分派', () => {
    it('两路真并行：每路串行、4 帧按 2 批跑完（1 路会退化成 4 批）', async () => {
        // 假识别函数按「每路一次只干一帧」串行（与真 worker 的进程内串行同构），
        // 否则 4 帧会同时冲进假函数，墙钟根本无法区分 1 路与 2 路
        const perLane = new Map();
        const harness = createHarness({
            recognizeFrame: (framePath, recognizeOptions) => {
                const label = laneLabel(recognizeOptions.client);
                const prev = perLane.get(label) ?? Promise.resolve({ ok: true, lines: [] });
                const next = prev.then(async () => {
                    await new Promise((resolve) => setTimeout(resolve, 20));
                    return { ok: true, lines: [framePath] };
                });
                perLane.set(label, next);
                return next;
            }
        });
        assert.equal((await harness.pool.ensureReady()).ok, true);
        // 首帧成功是第二路懒启动的唯一开关：先跑一帧把它触发出来
        await harness.pool.recognize('frame-0');
        await waitForLane2(harness);
        assert.equal(harness.clients.length, 2);
        const started = Date.now();
        await Promise.all([
            harness.pool.recognize('frame-1'),
            harness.pool.recognize('frame-2'),
            harness.pool.recognize('frame-3'),
            harness.pool.recognize('frame-4')
        ]);
        const elapsed = Date.now() - started;
        // 每路串行后，墙钟能真正区分：2 批 ≈ 40ms，1 路会退化成 4 批 ≈ 80ms
        assert.ok(elapsed < 70, `4 帧应接近 2 批（40ms），实测 ${elapsed}ms`);
        // 派发按「在途最少」轮转：第 3、4 帧回到前两路，而不是全排在 lane1 后面
        assert.deepEqual(harness.dispatched.slice(1), ['lane1', 'lane2', 'lane1', 'lane2']);
        await harness.pool.dispose();
    });
    it('第二路懒创建：lane1 首帧成功之前不调用第二次 clientFactory', async () => {
        const harness = createHarness();
        await harness.pool.ensureReady();
        // 预热只建第一路——两路同时加载模型会把启动阶段的内存顶满
        assert.equal(harness.clients.length, 1);
        await harness.pool.recognize('frame-0');
        await waitForLane2(harness);
        assert.equal(harness.clients.length, 2);
        await harness.pool.dispose();
    });
    it('单路分档：全程只有一个客户端，第二路永不创建', async () => {
        const harness = createHarness({ lanes: 1 });
        await harness.pool.ensureReady();
        for (let i = 0; i < 3; i += 1)
            await harness.pool.recognize(`frame-${i}`);
        assert.equal(harness.clients.length, 1);
        assert.deepEqual(harness.dispatched, ['lane1', 'lane1', 'lane1']);
        await harness.pool.dispose();
    });
});
describe('createVideoOcrPool · 保险丝', () => {
    it('内存低于水位：第二路退役一次，在途结果不丢，后续只用单路', async () => {
        const harness = createHarness({
            recognizeFrame: async (framePath) => {
                await new Promise((resolve) => setTimeout(resolve, 10));
                return { ok: true, lines: [framePath] };
            }
        });
        await harness.pool.ensureReady();
        await harness.pool.recognize('frame-0');
        await waitForLane2(harness);
        // 水位掉到 1GB：低于 1.5GB 门槛
        harness.setFreeMem(1024 * MB);
        const inFlight = harness.pool.recognize('frame-1');
        const afterFuse = await harness.pool.recognize('frame-2');
        assert.deepEqual(afterFuse, { ok: true, lines: ['frame-2'] });
        assert.deepEqual(await inFlight, { ok: true, lines: ['frame-1'] });
        assert.equal(harness.clients[1].disposeCount, 1);
        assert.deepEqual(harness.pool.getStats().retiredOrdinals, [2]);
        await harness.pool.recognize('frame-3');
        // frame-3 之后不会再派给 lane2（它已退役）
        assert.equal(harness.dispatched.at(-1), 'lane1');
        await harness.pool.dispose();
    });
    it('第二路预热失败：退回单路，不判整段失败', async () => {
        const harness = createHarness({ lane2WarmupError: '模型加载失败' });
        assert.equal((await harness.pool.ensureReady()).ok, true);
        assert.deepEqual(await harness.pool.recognize('frame-0'), {
            ok: true,
            lines: ['frame-0']
        });
        // 触发第二路创建并让它预热失败
        for (let i = 0; i < 20 && harness.clients.length < 2; i += 1) {
            await new Promise((resolve) => setTimeout(resolve, 1));
            await harness.pool.recognize(`frame-${i + 1}`);
        }
        await new Promise((resolve) => setTimeout(resolve, 5));
        assert.equal(harness.clients.length, 2);
        assert.deepEqual(harness.pool.getStats().retiredOrdinals, [2]);
        assert.equal(harness.pool.hasLiveLane(), true);
        assert.deepEqual(await harness.pool.recognize('frame-99'), {
            ok: true,
            lines: ['frame-99']
        });
        await harness.pool.dispose();
    });
    it('第一路预热失败：ensureReady 返回失败原因，recognize 抛 NoOcrLaneAvailableError', async () => {
        const clients = [];
        const pool = createVideoOcrPool({
            lanes: 1,
            clientFactory: () => {
                const client = new FakeLaneClient('lane1', '子进程起不来');
                clients.push(client);
                return client;
            },
            recognizeFrame: async () => ({ ok: true, lines: [] }),
            onWarn: () => undefined
        });
        const ready = await pool.ensureReady();
        assert.equal(ready.ok, false);
        assert.equal(ready.reason, '子进程起不来');
        await assert.rejects(() => pool.recognize('frame-0'), NoOcrLaneAvailableError);
        await pool.dispose();
    });
    it('首帧就崩溃：该路退役，池无在岗 lane，后续帧抛 NoOcrLaneAvailableError', async () => {
        let failOnce = true;
        const harness = createHarness({
            recognizeFrame: async (framePath, recognizeOptions) => {
                if (failOnce) {
                    failOnce = false;
                    const client = harness.clients.find((c) => c.label === laneLabel(recognizeOptions.client));
                    if (client)
                        client.status = 'failed';
                    throw new Error('worker 崩溃');
                }
                return { ok: true, lines: [framePath] };
            }
        });
        await harness.pool.ensureReady();
        // 首帧就崩：没有第二路可退，池只能报「无可用通道」
        await assert.rejects(() => harness.pool.recognize('frame-0'), NoOcrLaneAvailableError);
        assert.equal(harness.pool.hasLiveLane(), false);
        await assert.rejects(() => harness.pool.recognize('frame-1'), NoOcrLaneAvailableError);
        await harness.pool.dispose();
    });
    it('getStatus 报 failed：该路退役，剩下的帧改走另一路', async () => {
        let poisoned = false;
        const harness = createHarness({
            recognizeFrame: async (framePath, recognizeOptions) => {
                const client = harness.clients.find((c) => c.label === laneLabel(recognizeOptions.client));
                // 只让第一路在首帧后报 failed，第二路保持健康
                if (!poisoned && client) {
                    poisoned = true;
                    client.status = 'failed';
                }
                return { ok: true, lines: [framePath] };
            }
        });
        await harness.pool.ensureReady();
        await harness.pool.recognize('frame-0');
        await waitForLane2(harness);
        assert.deepEqual(harness.pool.getStats().retiredOrdinals, [1]);
        assert.deepEqual(await harness.pool.recognize('frame-1'), { ok: true, lines: ['frame-1'] });
        assert.equal(harness.dispatched.at(-1), 'lane2');
        await harness.pool.dispose();
    });
    it('两路全退役：后续帧抛 NoOcrLaneAvailableError', async () => {
        const harness = createHarness({
            recognizeFrame: async () => {
                // 不管派给谁，都让它报 failed
                for (const client of harness.clients)
                    client.status = 'failed';
                return { ok: true, lines: [] };
            }
        });
        await harness.pool.ensureReady();
        await harness.pool.recognize('frame-0');
        await waitForLane2(harness);
        await harness.pool.recognize('frame-1');
        assert.deepEqual([...harness.pool.getStats().retiredOrdinals].sort(), [1, 2]);
        await assert.rejects(() => harness.pool.recognize('frame-2'), NoOcrLaneAvailableError);
        await harness.pool.dispose();
    });
});
describe('createVideoOcrPool · 连续超时熔断', () => {
    const TIMEOUT_RESULT = () => ({
        ok: false,
        reason: 'OCR 识别超时',
        timeout: true
    });
    it('同一路连续 2 次超时：熔断退役并重建子进程，新进程接管后续帧', async () => {
        let timeouts = 0;
        const harness = createHarness({
            recognizeFrame: async (framePath, recognizeOptions) => {
                // 只有原生 lane1（label lane1）连续超时；重建出来的新 lane1（label lane2）成功
                if (laneLabel(recognizeOptions.client) === 'lane1' && timeouts < 2) {
                    timeouts += 1;
                    return TIMEOUT_RESULT();
                }
                return { ok: true, lines: [framePath] };
            }
        });
        await harness.pool.ensureReady();
        assert.deepEqual(await harness.pool.recognize('frame-0'), TIMEOUT_RESULT());
        assert.deepEqual(await harness.pool.recognize('frame-1'), TIMEOUT_RESULT());
        // 连续第 2 次超时已触发熔断：旧 client 收尾释放，重建的新 client 接管下一帧
        await new Promise((resolve) => setTimeout(resolve, 5));
        assert.equal(harness.clients.length, 2);
        assert.equal(harness.clients[0].disposeCount, 1);
        assert.deepEqual(await harness.pool.recognize('frame-2'), { ok: true, lines: ['frame-2'] });
        assert.equal(harness.dispatched.at(-1), 'lane2');
        await harness.pool.dispose();
    });
    it('单次超时后成功：计数清零，不熔断', async () => {
        let timedOut = false;
        const harness = createHarness({
            recognizeFrame: async (framePath) => {
                if (!timedOut) {
                    timedOut = true;
                    return TIMEOUT_RESULT();
                }
                return { ok: true, lines: [framePath] };
            }
        });
        await harness.pool.ensureReady();
        assert.deepEqual(await harness.pool.recognize('frame-0'), TIMEOUT_RESULT());
        assert.deepEqual(await harness.pool.recognize('frame-1'), { ok: true, lines: ['frame-1'] });
        // 没到连续阈值：不退役、不重建
        assert.deepEqual(harness.pool.getStats().retiredOrdinals, []);
        assert.equal(harness.dispatched.at(-1), 'lane1');
        await harness.pool.dispose();
    });
    it('非超时失败不进连续计数：结果照常返回，进程不换', async () => {
        const harness = createHarness({
            recognizeFrame: async () => ({ ok: false, reason: 'OCR 识别失败' })
        });
        await harness.pool.ensureReady();
        for (let i = 0; i < 3; i += 1) {
            assert.deepEqual(await harness.pool.recognize(`frame-${i}`), {
                ok: false,
                reason: 'OCR 识别失败'
            });
        }
        assert.deepEqual(harness.pool.getStats().retiredOrdinals, []);
        assert.equal(harness.clients.length, 1);
        await harness.pool.dispose();
    });
    it('重建后仍连续超时：永久退役，不再重建', async () => {
        let timeouts = 0;
        const harness = createHarness({
            recognizeFrame: async () => {
                if (timeouts < 4) {
                    timeouts += 1;
                    return TIMEOUT_RESULT();
                }
                return { ok: true, lines: ['x'] };
            }
        });
        await harness.pool.ensureReady();
        await harness.pool.recognize('frame-0'); // 超时 #1
        await harness.pool.recognize('frame-1'); // 超时 #2 → 熔断重建（新 lane1）
        await new Promise((resolve) => setTimeout(resolve, 5));
        await harness.pool.recognize('frame-2'); // 新 lane1 超时 #1
        await harness.pool.recognize('frame-3'); // 新 lane1 超时 #2 → 永久退役
        await new Promise((resolve) => setTimeout(resolve, 5));
        assert.equal(harness.clients.length, 2); // 重建额度已用完，不再新建
        assert.deepEqual([...harness.pool.getStats().retiredOrdinals].sort(), [1]);
        // 池无活路：后续帧抛错（videoDigestService 会归一成逐帧失败）
        await assert.rejects(() => harness.pool.recognize('frame-4'), NoOcrLaneAvailableError);
        await harness.pool.dispose();
    });
    it('第二路连续超时：熔断重建第二路，第一路照常派发', async () => {
        let timeouts2 = 0;
        const harness = createHarness({
            recognizeFrame: async (framePath, recognizeOptions) => {
                // 只有原生 lane2（label lane2）连续超时；重建出来的（label lane3）成功
                if (laneLabel(recognizeOptions.client) === 'lane2' && timeouts2 < 2) {
                    timeouts2 += 1;
                    return TIMEOUT_RESULT();
                }
                return { ok: true, lines: [framePath] };
            }
        });
        await harness.pool.ensureReady();
        await harness.pool.recognize('frame-0');
        await waitForLane2(harness);
        // 并发成对派发：在途相同优先 lane1，第二帧落到 lane2
        await Promise.all([harness.pool.recognize('frame-1'), harness.pool.recognize('frame-2')]);
        await Promise.all([harness.pool.recognize('frame-3'), harness.pool.recognize('frame-4')]);
        // lane2 已熔断退役并开始重建；期间 lane1 照常接帧
        assert.deepEqual(await harness.pool.recognize('frame-5'), { ok: true, lines: ['frame-5'] });
        assert.equal(harness.dispatched.at(-1), 'lane1');
        await waitForLane2(harness);
        assert.equal(harness.clients.length, 3);
        await Promise.all([harness.pool.recognize('frame-6'), harness.pool.recognize('frame-7')]);
        assert.ok(harness.dispatched.slice(-2).includes('lane3'), '重建后的第二路应重新参与派发');
        await harness.pool.dispose();
    });
    it('内存水位退役的第二路不会被自动拉起（终态裁定），重建额度只归超时熔断', async () => {
        const harness = createHarness();
        await harness.pool.ensureReady();
        await harness.pool.recognize('frame-0');
        await waitForLane2(harness);
        harness.setFreeMem(1024 * MB);
        await harness.pool.recognize('frame-1'); // 触发内存熔断
        await harness.pool.recognize('frame-2');
        harness.setFreeMem(16_000 * MB); // 内存恢复
        await harness.pool.recognize('frame-3');
        await harness.pool.recognize('frame-4');
        // 仍然只用 lane1：内存退役是终态，不被懒启动 / ensureReady 悄悄重建
        assert.equal(harness.clients.length, 2);
        assert.equal(harness.dispatched.at(-1), 'lane1');
        await harness.pool.dispose();
    });
});
describe('createVideoOcrPool · 收尾', () => {
    it('dispose 幂等，且每个客户端只被释放一次', async () => {
        const harness = createHarness();
        await harness.pool.ensureReady();
        await harness.pool.recognize('frame-0');
        await waitForLane2(harness);
        await harness.pool.dispose();
        await harness.pool.dispose();
        assert.deepEqual(harness.clients.map((client) => client.disposeCount), [1, 1]);
        // 释放后再识别不再新起进程，直接抛错
        await assert.rejects(() => harness.pool.recognize('frame-1'), NoOcrLaneAvailableError);
        assert.equal(harness.clients.length, 2);
    });
    it('dispose 会等第二路建完再收，不留残留子进程', async () => {
        const harness = createHarness();
        await harness.pool.ensureReady();
        // 首帧成功触发第二路创建，但**不等它建好**就收尾
        await harness.pool.recognize('frame-0');
        await harness.pool.dispose();
        assert.equal(harness.clients.length, 2);
        assert.equal(harness.clients[1].disposeCount, 1);
    });
});
