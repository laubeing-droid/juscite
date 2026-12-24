/** PS 组吸收套件：每个施工包一段，按登记顺序跑；整组跑法 node probes/absorb-run.mjs PS。 */
import { section } from './absorb-suite.mjs';
// 各施工包在文件末尾追加一段：section('<包号>', '<标题>', async () => { ... });

section('PS04', '重任务、资源与费用：额度双层准入、视频并发/取消/中断保留、用量单价未知单列与账单口径', async () => {
  // 施工单 verify_only：本段零产品代码改动，全部为现状契约断言（2026-12-14 实读）。
  // 并发语义现契约：线程层 busy 409/queued 在 store/db.ts createTurnWithItem（P13-W27）；
  // 全局模型流并发在 pi-delegate 内 ModelAdmission FIFO（P13-W25，d96f9a7a 迁出 turn-manager）。
  // 用量契约：单价未知不写 0——事件/映射保留 null＋usageKnown（P13-W24，89bee587）；
  // 「取消后已发出的请求仍可能计费」UI 注明归 P13-W06 A1123(b)（未施工，段内 PENDING 标记，不作假绿断言）。
  const { default: assert } = await import('node:assert/strict');
  const { execFileSync, execSync } = await import('node:child_process');
  const { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { pathToFileURL } = await import('node:url');

  const checks = [];
  const check = (name, pass, evidence) => {
    checks.push({ name, pass: !!pass });
    if (!pass) console.log('PS04-FAIL ' + name + (evidence ? ' :: ' + String(evidence).slice(0, 300) : ''));
    else if (evidence) console.log('PS04-OK ' + name + ' :: ' + String(evidence).slice(0, 160));
  };
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  // ============ 额度（场景1）：默认额度 + 真实 ModelAdmission FIFO + 线程层 busy/queued ============
  // 默认额度断言用干净 env 的子进程读模块常量（权威），不依赖本进程 import 顺序。
  const admissionUrl = pathToFileURL(join(process.cwd(), 'runtime', 'dist', 'delegate', 'model-admission.js')).href;
  const childConcurrency = envValue => execFileSync(process.execPath, ['-e',
    `import(${JSON.stringify(admissionUrl)}).then(m => console.log(m.MODEL_STREAM_CONCURRENCY))`],
    { env: envValue === undefined
      ? Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'JUSCITE_MODEL_STREAM_CONCURRENCY'))
      : { ...process.env, JUSCITE_MODEL_STREAM_CONCURRENCY: envValue },
      encoding: 'utf8' }).trim();
  check('S0 默认额度常量=4（env 干净子进程读 dist）', childConcurrency(undefined) === '4', 'env缺省→' + childConcurrency(undefined));
  check('S0b env 可调（JUSCITE_MODEL_STREAM_CONCURRENCY=2 → 2）', childConcurrency('2') === '2', 'env=2→' + childConcurrency('2'));
  {
    const src = readFileSync(join(process.cwd(), 'runtime', 'src', 'delegate', 'model-admission.ts'), 'utf8');
    check('S0c 源头逐名：额度读 JUSCITE_MODEL_STREAM_CONCURRENCY、界外回退默认 4',
      src.includes('Number(process.env.JUSCITE_MODEL_STREAM_CONCURRENCY)') && src.includes('? value : 4;'));
  }
  {
    // 真实 ModelAdmission 类（产品同一实现）：limit=2 下排队等待/释放派发/取消清理/额度回收，不卡死
    const { createModelAdmission } = await import('../runtime/dist/delegate/model-admission.js');
    const a = createModelAdmission(2);
    let r3release = null;
    const r1 = await a.acquire('s');
    const r2 = await a.acquire('s');
    let g3 = false;
    a.acquire('s').then(r => { g3 = true; r3release = r; }, () => {});
    await sleep(60);
    check('S1 超额度第三请求在准入队列等待（排队不拒绝不卡死）', g3 === false);
    r1();
    await sleep(60);
    check('S2 额度释放后 FIFO 派发等待者', g3 === true);
    const ac = new AbortController();
    let g4 = false, e4 = null;
    a.acquire('s', ac.signal).then(() => { g4 = true; }, e => { e4 = e; });
    await sleep(60);
    check('S3 满额第四请求排队等待', g4 === false);
    ac.abort();
    await sleep(60);
    check('S4 等待者取消：reject 且不再 grant（取消清理）', g4 === false && e4 != null, e4 && String(e4).slice(0, 60));
    r1(); r1(); // 双重释放幂等，不得把 active 打负
    r2(); if (r3release) r3release();
    await sleep(60);
    check('S4b 取消者不复活、双重释放幂等', g4 === false);
    const r5 = await a.acquire('s');
    check('S5 额度回收后新请求即刻接纳（回收生效）', typeof r5 === 'function');
    r5();
  }
  {
    // 线程层（store/db.ts createTurnWithItem）：忙线程无 queue 具名 409、queue:true 落 queued、前轮收尾 FIFO 派发
    const { openStore } = await import('../runtime/dist/store/db.js');
    const { EventBus } = await import('../runtime/dist/server/events.js');
    const { TurnManager } = await import('../runtime/dist/delegate/turn-manager.js');
    const { RuntimeApiError } = await import('../runtime/dist/contract/types.js');
    const root = mkdtempSync(join(tmpdir(), 'ps04-quota-'));
    const store = openStore(root);
    const bus = new EventBus(store);
    const delegate = {
      name: 'ps04-gated',
      execute: input => new Promise(r => { if (input.signal.aborted) r(); else input.signal.addEventListener('abort', () => r(), { once: true }) }),
      abort: async () => {},
    };
    const turns = new TurnManager(store, bus, delegate, 'auto');
    const thA = 'ps04-th-a', thB = 'ps04-th-b';
    store.createThread({ id: thA, title: thA, status: 'idle', mode: 'agent' });
    store.createThread({ id: thB, title: thB, status: 'idle', mode: 'agent' });
    const t1 = turns.startTurn(thA, { prompt: 'PS04 占额一' });
    check('S6 闲线程直接 running', store.getTurn(t1.turnId)?.status === 'running', store.getTurn(t1.turnId)?.status);
    let refused = null;
    try { turns.startTurn(thA, { prompt: 'PS04 不排队' }); } catch (e) { refused = e; }
    check('S7 忙线程无 queue → 具名 409 turn_in_progress（消息含 already has a running turn）',
      refused instanceof RuntimeApiError && refused.status === 409 && refused.code === 'turn_in_progress'
        && /already has a running turn/.test(refused.message),
      refused ? `${refused.status}:${refused.code}:${refused.message}` : '未抛错');
    const tq = turns.startTurn(thA, { prompt: 'PS04 排队' }, { queue: true });
    check('S8 queue:true 忙线程落 queued 接纳（回执 queued:true + 库态 queued）',
      tq.queued === true && store.getTurn(tq.turnId)?.status === 'queued', JSON.stringify(tq));
    const t2 = turns.startTurn(thB, { prompt: 'PS04 另一线程' });
    check('S9 线程间互不阻塞（全局并发等待在模型流准入层，S1-S5 已证）',
      store.getTurn(t2.turnId)?.status === 'running', store.getTurn(t2.turnId)?.status);
    turns.interruptTurn(thA, t1.turnId);
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline && store.getTurn(tq.turnId)?.status !== 'running') await sleep(50);
    check('S10 前轮收尾（interrupt → aborted）后 queued 自动派发为 running（不卡死）',
      store.getTurn(t1.turnId)?.status === 'aborted' && store.getTurn(tq.turnId)?.status === 'running',
      JSON.stringify({ t1: store.getTurn(t1.turnId)?.status, tq: store.getTurn(tq.turnId)?.status }));
    turns.interruptTurn(thA, tq.turnId);
    turns.interruptTurn(thB, t2.turnId);
    await sleep(200);
    store.close?.();
  }

  // ============ 视频三面（场景2/3/4）：R 组走真宿主 rig；I 组直调 service 重启语义 ============
  const { resolveVideoEnvironment } = await import('../plugins/dsh-engine/workspace/video/context.js');
  const { createVideoService } = await import('../plugins/dsh-engine/workspace/video.js');
  const videoRoot = mkdtempSync(join(tmpdir(), 'ps04-video-'));
  const synthDir = join(videoRoot, 'synth'); mkdirSync(synthDir, { recursive: true });
  const FFMPEG = resolveVideoEnvironment({}).ffmpegPath;
  check('V0 vendor ffmpeg 可用（真跑前提）', !!FFMPEG && existsSync(FFMPEG), FFMPEG || 'ffmpeg 未找到');
  const synth = join(synthDir, 'ps04-synthetic.mp4');
  if (FFMPEG) {
    execFileSync(FFMPEG, ['-f', 'lavfi', '-i', 'testsrc=duration=20:size=320x240:rate=5', '-pix_fmt', 'yuv420p', '-y', synth], { stdio: 'ignore' });
    check('V0b 合成视频生成（20s testsrc）', statSync(synth).size > 10000, 'size=' + statSync(synth).size);
  }
  const svcHandles = [];
  const rig = await (async () => {
    const { absorbRig } = await import('./absorb-rig.mjs');
    return absorbRig({ plugins: ['workspace'], domain: 'workspace' });
  })();
  try {
    if (FFMPEG) {
      // R：并发竞争（场景2）——真宿主 HTTP 面，第二个 start 具名 409 video_worker_busy
      const call = async (path, init) => {
        const route = rig.host.connectionFetchResolve(path);
        assert.ok(route, '路由缺失 ' + path);
        const res = await route.fetch(new Request(rig.base + path, init));
        return { status: res.status, json: await res.json().catch(() => null) };
      };
      const post = (path, body) => call(path, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
      const started = await post('/api/juscite-workspace/video/start', { filePath: synth, asrProvider: 'none' });
      const job = started.json?.job ?? started.json;
      check('V1 第一任务在途 running/pending', [200, 201].includes(started.status) && ['running', 'pending'].includes(job?.status),
        `${started.status} ${job?.status}`);
      const busy = await post('/api/juscite-workspace/video/start', { filePath: synth, asrProvider: 'none' });
      check('V2 并发竞争：第二个视频请求具名 409 video_worker_busy',
        busy.status === 409 && busy.json?.ok === false && busy.json?.error === 'video_worker_busy',
        `${busy.status} ${busy.json?.error}`);
      // 取消释放（场景3）：cancel → cancelled + 产物保留文案 + ffmpeg 子进程零残留
      const cancelled = await post('/api/juscite-workspace/video/cancel', { id: job.id });
      check('V3 取消后任务 cancelled、提示已停止且产物保留',
        cancelled.json?.job?.status === 'cancelled' && String(cancelled.json?.job?.message || '').includes('任务已停止'),
        `${cancelled.json?.job?.status} :: ${String(cancelled.json?.job?.message || '').slice(0, 80)}`);
      let ffmpegLeft = null;
      for (let i = 0; i < 6; i++) {
        await sleep(700);
        ffmpegLeft = execFileSync('powershell', ['-NoProfile', '-Command',
          '$c = @(Get-CimInstance Win32_Process -Filter "Name=\'ffmpeg.exe\'").Count; Write-Output $c'], { encoding: 'utf8' }).trim();
        if (ffmpegLeft === '0') break;
      }
      check('V4 取消后 ffmpeg 子进程零残留（worker/句柄回收可观察面）', ffmpegLeft === '0', 'count=' + ffmpegLeft);
    }
    // I：中断保留（场景4）——同 dataDir 两个 service 实例 = 进程重启扫描（createVideoService 为产品构造器）
    if (FFMPEG) {
      const dataDir2 = join(videoRoot, 'data2');
      const svc1 = createVideoService({ dataDir: dataDir2 }); svcHandles.push(svc1);
      const j1 = await svc1.start({ filePath: synth, asrProvider: 'none' });
      await svc1.cancel(j1.job.id); // 先清场，保证 active 空，再造「进程死掉留下 running」形态
      const id2 = 'aabbccddeeff';
      const dir2 = join(dataDir2, 'video', 'jobs', id2); mkdirSync(dir2, { recursive: true });
      mkdirSync(join(dir2, 'work'), { recursive: true });
      const info = statSync(synth);
      writeFileSync(join(dir2, 'work', 'frames-complete.json'), JSON.stringify({ synthetic: true, frames: 3 }));
      writeFileSync(join(dir2, 'audio-progress.json'), JSON.stringify({ completed: false, segments: [{ startMs: 0, text: '合成片段' }] }));
      writeFileSync(join(dir2, 'job.json'), JSON.stringify({
        id: id2, owner: 'juscite-workspace-video-v1', sourcePath: synth, sourceSize: info.size, sourceMtimeMs: info.mtimeMs,
        fileName: 'ps04-synthetic.mp4', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
        status: 'running', progress: { phase: 'extracting', percent: 10 }, stages: { probing: 'completed' },
        artifacts: { frames: 'work/frames-complete.json', audioProgress: 'audio-progress.json' }, attempts: [], options: { asrProvider: 'none', visualJudge: false, allowExternal: false },
      }));
      const svc2 = createVideoService({ dataDir: dataDir2 }); svcHandles.push(svc2); // 重启：构造时扫描 jobsDir
      const afterRestart = svc2.status(id2);
      check('I1 重启后在途任务标 interrupted', afterRestart.job.status === 'interrupted', afterRestart.job.status);
      check('I2 提示「上次进程已中断」且产物保留可重试',
        String(afterRestart.job.message || '').includes('上次进程已中断') && String(afterRestart.job.message || '').includes('产物保留'), afterRestart.job.message);
      check('I3 已完成的抽帧/识别片段仍在（artifacts 键保留）',
        afterRestart.job.artifacts.some(a => a.key === 'frames') && afterRestart.job.artifacts.some(a => a.key === 'audioProgress'),
        JSON.stringify(afterRestart.job.artifacts.map(a => a.key)));
      const retried = await svc2.retry(id2);
      check('I4 中断任务 retry 入口可达、重跑接纳（只重试未完成部分）', ['running', 'pending'].includes(retried.job.status), retried.job.status);
      const retriedCancelled = await svc2.cancel(id2);
      check('I5 重跑可再取消收尾（合成闭环）', retriedCancelled.job.status === 'cancelled', retriedCancelled.job.status);
    }
  } finally {
    await rig.close();
    for (const svc of svcHandles) { try { await svc.close(); } catch { /* 收尾幂等 */ } }
  }

  // ============ U/W/N 用量与费用（场景5/6 + 负向）：GET /v1/usage 合成核对 + 源头逐名 ============
  {
    const { openStore } = await import('../runtime/dist/store/db.js');
    const { EventBus } = await import('../runtime/dist/server/events.js');
    const { TurnManager } = await import('../runtime/dist/delegate/turn-manager.js');
    const { RuntimeApiError } = await import('../runtime/dist/contract/types.js');
    const { createHttpServer } = await import('../runtime/dist/server/http-server.js');
    const { ApprovalGate } = await import('../runtime/dist/server/approval-gate.js');
    const { UserInputGate } = await import('../runtime/dist/server/user-input-gate.js');
    const { resolveModelCatalog } = await import('../runtime/dist/server/model-face.js');
    const usageRoot = mkdtempSync(join(tmpdir(), 'ps04-usage-'));
    const store = openStore(usageRoot);
    const bus = new EventBus(store);
    const delegate = {
      name: 'ps04-gated',
      execute: input => new Promise(r => { if (input.signal.aborted) r(); else input.signal.addEventListener('abort', () => r(), { once: true }) }),
      abort: async () => {},
    };
    const turns = new TurnManager(store, bus, delegate, 'auto');
    const gate = new ApprovalGate(store, bus, { timeoutMs: 120000 });
    const server = createHttpServer({
      config: { host: '127.0.0.1', port: 0, dataDir: usageRoot, insecure: true, token: '', startedAt: new Date() },
      store, bus, turns, servedModel: 'ps04-synth-model', modelCatalog: resolveModelCatalog('ps04-synth-model'),
      gate, userInputGate: new UserInputGate(), compaction: { schedule: () => {} },
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    try {
      const port = server.address().port;
      const get = async path => { const res = await fetch(`http://127.0.0.1:${port}${path}`); return { status: res.status, json: await res.json() } };
      // 合成事件按 pi-delegate.ts:1642-1655 现行发射形态（P13-W24 契约）：有价 acme（USD 估算 0.012）、无价 beta（估算 null，usageKnown=true）
      const PSRC = { currency: 'USD', source: 'synthetic-catalog', version: '2026-12' };
      const thA = 'ps04-u-priced', thB = 'ps04-u-unpriced';
      store.createThread({ id: thA, title: thA, status: 'idle', mode: 'agent' });
      store.createThread({ id: thB, title: thB, status: 'idle', mode: 'agent' });
      bus.emit(thA, 'usage', {
        model: 'acme/priced', modelId: 'priced', modelRole: 'primary', slotIndex: 0,
        chainId: 'ps04-chain-a', stepIndex: 0, outcome: 'stop', ttftMs: 42,
        usage: { promptTokens: 100, completionTokens: 50, reasoningTokens: null, totalTokens: 150, cachedTokens: null, cacheHitTokens: null, cacheMissTokens: null, cacheHitRate: null, turns: 1, costUsd: 0.012, usageKnown: true, usagePartial: false, estimatedCost: { amount: '0.012', currency: 'USD' }, priceSource: PSRC, providerCostUsd: null },
        usageKnown: true, usagePartial: false, estimatedCost: { amount: '0.012', currency: 'USD' },
        pricingSnapshot: PSRC, priceSource: PSRC, providerCostUsd: null,
        tokens: { input: 100, output: 50, reasoning: null, cache: { read: null, write: null } },
        cost: 0.012,
      });
      bus.emit(thB, 'usage', {
        model: 'beta/unpriced', modelId: 'unpriced', modelRole: 'primary', slotIndex: 0,
        chainId: 'ps04-chain-b', stepIndex: 0, outcome: 'stop', ttftMs: 30,
        usage: { promptTokens: 200, completionTokens: 80, reasoningTokens: null, totalTokens: 280, cachedTokens: null, cacheHitTokens: null, cacheMissTokens: null, cacheHitRate: null, turns: 1, costUsd: null, usageKnown: true, usagePartial: false, estimatedCost: null, priceSource: null, providerCostUsd: null },
        usageKnown: true, usagePartial: false, estimatedCost: null,
        pricingSnapshot: null, priceSource: null, providerCostUsd: null,
        tokens: { input: 200, output: 80, reasoning: null, cache: { read: null, write: null } },
        cost: null,
      });
      const persisted = store.usageEvents();
      check('U0 两条合成用量事件落库', persisted.length === 2, 'n=' + persisted.length);
      const unpriced = persisted.find(ev => ev.model === 'beta/unpriced');
      check('U1 单价未知模型事件落库保留未知（cost 为 null，不再写 0——P13-W24 契约）',
        !!unpriced && (unpriced.cost ?? null) === null && (unpriced.usageKnown ?? null) === true,
        JSON.stringify({ model: unpriced?.model, cost: unpriced?.cost, usageKnown: unpriced?.usageKnown }));
      const usage = await get('/v1/usage');
      check('U2 GET /v1/usage 200', usage.status === 200, String(usage.status));
      const total = usage.json?.total ?? {};
      check('U3 估算合计只含有价模型（USD 0.012；HALF_UP 8 位串）',
        Math.abs(Number(total.cost) - 0.012) < 1e-9
          && Array.isArray(total.costs) && total.costs.some(c => c.currency === 'USD' && c.amount === '0.01200000'),
        JSON.stringify({ cost: total.cost, costs: total.costs }));
      check('U4 单价未知单列未计入（unknownCount=1 不并入合计；knownCount=1；无价线程桶同样单列）',
        total.knownCount === 1 && total.unknownCount === 1 && total.partialCount === 0
          && (() => { const t = (usage.json?.threads ?? []).find(t => t.threadId === thB) ?? {}; return (t.unknownCount ?? 0) >= 1 && (t.cost ?? null) === null; })(),
        JSON.stringify({ known: total.knownCount, unknown: total.unknownCount, partial: total.partialCount }));
      const byThread = await get('/v1/usage?group_by=thread');
      check('U5 renderer wire 面 group_by=thread buckets/totals 在（用量页数据源可用）',
        byThread.status === 200 && Array.isArray(byThread.json?.buckets) && byThread.json?.totals, 'buckets=' + (byThread.json?.buckets?.length ?? 'null'));
      const byModel = await get('/v1/usage?group_by=model');
      const betaBucket = (byModel.json?.buckets ?? []).find(b => b.model === 'beta/unpriced') ?? {};
      check('U5b group_by=model 无价模型桶 token 面在（花费单列面由 U4 线程桶与 W3 渲染面承载）',
        byModel.status === 200 && Number(betaBucket.input_tokens ?? betaBucket.inputTokens) === 200, JSON.stringify(betaBucket).slice(0, 120));
      server.closeAllConnections?.();
    } finally { server.close(); store.close?.(); }

    // W：源头逐名（P13-W24 落码面 + 渲染文案面；GUI 人工观察面 not_run——桌面应用禁跑）
    const read = p => readFileSync(join(process.cwd(), p), 'utf8');
    const piDelegate = read('runtime/src/delegate/pi-delegate.ts');
    check('W1 未知费用保留 null 不写 0（pi-delegate 逐名：USD 才取数、cost: costUsd）',
      piDelegate.includes('const costUsd = estimatedCost?.currency === \'USD\' ? Number(estimatedCost.amount) : null;')
        && piDelegate.includes('cost: costUsd,')
        && !piDelegate.includes('cost: u.cost?.total ?? 0'));
    const mapper = read('shell-source/src/renderer/src/agent/juscite-mapper.ts');
    check('W2 界面映射保留未知（juscite-mapper 逐名：零值且 usageKnown!==true → null；usageKnown 透传）',
      mapper.includes('costUsd: usage.costUsd === 0 && usage.usageKnown !== true ? null : usage.costUsd ?? null,')
        && mapper.includes('usageKnown: usage.usageKnown,')
        && !mapper.includes('costUsd: usage.costUsd ?? 0,'));
    const hook = read('shell-source/src/renderer/src/hooks/use-thread-usage.ts');
    check('W3 单价未知/未计入渲染面在（use-thread-usage 逐名）',
      hook.includes("'单价未知'") && hook.includes('未计入'));
    const header = read('shell-source/src/renderer/src/components/SessionHeader.tsx');
    const composer = read('shell-source/src/renderer/src/components/chat/FloatingComposer.tsx');
    const settings = read('shell-source/src/renderer/src/components/settings-section-model.tsx');
    check('W3b 账单口径声明在（SessionHeader/FloatingComposer/设置页 逐名）',
      header.includes('估算以服务商实际账单为准') && composer.includes('估算以服务商实际账单为准')
        && settings.includes('实际以服务商账单为准'));
    // 在途费用精确文案「取消后已发出的请求仍可能计费」现状：全仓零匹配——归 P13-W06 A1123(b)（未施工）。
    // 不作断言（落地后 P13-W06 自有 section 正向断言）；此处只记 PENDING 证据，非验收通过项。
    let inflight = 0;
    for (const dir of ['runtime/src', 'plugins', 'shell-source/src']) {
      try {
        const out = execSync(`grep -rln "仍可能计费" "${join(process.cwd(), dir)}" 2>NUL`, { encoding: 'utf8' }).trim();
        inflight += out ? out.split(/\r?\n/).filter(Boolean).length : 0;
      } catch { /* grep 零匹配 exit 1 → 计 0 */ }
    }
    console.log(`PS04-PENDING(P13-W06): 界面注明「取消后已发出的请求仍可能计费，以服务商账单为准」与任务占用并进用量视图——归 P13-W06 A1123(b)，未施工；「仍可能计费」匹配文件数=${inflight}。非验收通过项，见施工记录剩余缺项。`);

    // N：负向（预期7）——不出现全局金额硬停（业主 2026-12-08 决定不做）。
    // 只查代码文件：来源登记等文档里写的「无金额硬停」是合规声明，不是实现。
    const hardStopFiles = [];
    for (const dir of ['runtime/src', 'plugins']) {
      try {
        const out = execSync(`grep -rliE "maxCost|costLimit|cost_limit|金额上限|金额硬停|usdCap|spendLimit|hardCapUsd" --include="*.js" --include="*.mjs" --include="*.cjs" --include="*.ts" --include="*.tsx" --include="*.py" --exclude-dir=node_modules "${join(process.cwd(), dir)}" 2>NUL`, { encoding: 'utf8' }).trim();
        hardStopFiles.push(...(out ? out.split(/\r?\n/).filter(Boolean) : []));
      } catch { /* 零匹配 exit 1 → 计 0 */ }
    }
    check('N1 负向：全仓（runtime/plugins 的代码文件）无全局金额硬停实现', hardStopFiles.length === 0,
      hardStopFiles.length ? '硬停模式匹配文件=' + hardStopFiles.join('；') : '硬停模式在代码文件中零匹配');
    check('N2 负向佐证：现有预算字段是 token 预算非金额（contract/types.ts tokenBudget）',
      read('runtime/src/contract/types.ts').includes('tokenBudget?: number | null;'));
  }

  const failed = checks.filter(c => !c.pass);
  console.log(`PS04-CHECKS ${checks.length - failed.length}/${checks.length}`);
  assert.equal(failed.length, 0, 'PS04 断言失败: ' + failed.map(f => f.name).join('；'));
});
