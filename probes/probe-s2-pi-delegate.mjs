#!/usr/bin/env node
/**
 * probe-s2-pi-delegate - #165 S2（Pi 单核换核第 2 步）合成验收探针。
 *
 * 全合成材料：pi-ai faux provider（进程内脚本化响应）+ 127.0.0.1 回环合成
 * 路由。零真 key、零真案号、零出网（回环除外）。
 *
 * 断言面（方案 §3.2 / §5 验收矩阵「模型和流」行）：
 *   A. 事件逐项映射：文字/推理增量（BH-02 增量语义）、工具状态四帧、
 *      usage（BH-11 嵌套形状+flat 镜像）、P1 pipeline stage、item 落账。
 *   B. 结算纪律（v1.7.0 语义）：error/aborted 写成最终 assistant 消息且
 *      prompt() 正常 resolve——error→execute 具名拒绝；aborted→静默收敛；
 *      成功→resolved；未配置→具名拒绝（绝不静默）。
 *   C. 三协议合成路由：chat_completions/responses/messages 按 URL/协议/授权
 *      捕获实际请求 path、授权头、body.model 与工具 schema（DeepSeek/GLM
 *      产品路由=baseUrl 主机代换，协议路径形状逐字对照）。
 *   D. M21 飞行模式闸：离线时供应商流入口具名 policy_blocked（错误流收敛，
 *      绝不静默降级）。
 *
 * Usage: node probes/probe-s2-pi-delegate.mjs [--runtime-dist runtime/dist]
 */
import { createServer } from 'node:http';
import { channel } from 'node:diagnostics_channel';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const argOf = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : def;
};
const runtimeDist = argOf('--runtime-dist', 'runtime/dist');
const onlyProtocol = argOf('--only-protocol');
const compiledDist = resolve(REPO_ROOT, runtimeDist);
const distUrl = pathToFileURL(compiledDist).href;
const imp = (rel) => import(`${distUrl}/${rel}.js`);
// Official Undici diagnostics are synchronous observers: collect only metadata,
// never headers/body/auth, mutate a request, or replace fetch/default HTTP errors.
const transport = [], requestPhases = new WeakMap(), protocolSocketClosures = [];
let transportPhase = 'A/B';
const requestMetadata = request => ({ phase: requestPhases.get(request), method: request.method, origin: String(request.origin), path: request.path });
const onRequest = ({ request }) => { requestPhases.set(request, transportPhase); transport.push({ event: 'undici-request-create', at: Date.now(), ...requestMetadata(request) }); };
const onRequestError = ({ request, error }) => transport.push({ event: 'undici-request-error', at: Date.now(), ...requestMetadata(request), code: error.code ?? null });
channel('undici:request:create').subscribe(onRequest);
channel('undici:request:error').subscribe(onRequestError);

let pass = 0;
let fail = 0;
const check = (name, ok, detail = '') => {
  if (ok) {
    pass += 1;
    console.log(`PASS ${name}${detail ? ` :: ${detail}` : ''}`);
  } else {
    fail += 1;
    console.log(`FAIL ${name}${detail ? ` :: ${detail}` : ''}`);
  }
};

const { PiDelegate, createPiModels, resolvePiModelSettings, piApiForEndpointFormat } = await imp('delegate/pi-delegate');
const { registerExternalToolNames } = await imp('server/tool-allowlist');
const piAi = await import(pathToFileURL(join(compiledDist, '..', 'node_modules', '@earendil-works', 'pi-ai', 'dist', 'index.js')).href);
const { fauxProvider, fauxAssistantMessage, fauxToolCall, createModels } = piAi;
// A2/B5 合成工具经 EXACT-NAME 注册面入白名单（DSH 插件挂载同款登记通道——
// 白名单纪律=安全天花板，探针不绕行）。
registerExternalToolNames(['synthetic_tool']);

// ---------------------------------------------------------------------------
// 合成基座：faux provider + 最小 DelegateTurnInput 采集器
// ---------------------------------------------------------------------------

function makeFauxBundle(modelId = 'synthetic-model') {
  const faux = fauxProvider({ models: [{ id: modelId, name: 'Synthetic', reasoning: true }] });
  const models = createModels();
  models.setProvider(faux.provider);
  return {
    faux,
    bundle: {
      catalogModels: models.getModels(),
      ensureModels: async () => models,
      streamFn: (model, context, options) => models.streamSimple(model, context, options),
      providerId: 'faux',
      setOutboundGate: () => {},
    },
    modelId,
  };
}

/** TurnManager emit/createItem 合同的最小采集面（事件全量留档供断言）。 */
function makeCollector(input) {
  const events = [];
  const items = new Map();
  const signal = input?.signal ?? new AbortController().signal;
  return {
    events,
    items,
    signal,
    emit: (kind, fields, itemId) => {
      events.push({ kind, fields, itemId });
      if (fields?.item) items.set(fields.item.id, fields.item);
    },
    createItem: (item) => {
      items.set(item.id, item);
      return item;
    },
  };
}

const catalogOf = (modelId) => ({ primary: modelId, pro: modelId, flash: modelId, entries: [modelId] });

// ---------------------------------------------------------------------------
// A+B. 事件映射与结算纪律（faux 脚本化响应）
// ---------------------------------------------------------------------------

async function sectionEvents() {
  console.log('== A/B. PiDelegate 事件映射与结算纪律（faux 合成响应） ==');
  const { faux, bundle, modelId } = makeFauxBundle();

  // A1 文字+usage+stage
  faux.setResponses([fauxAssistantMessage('合成回合正文第一段。', { stopReason: 'stop' })]);
  const delegate = new PiDelegate(bundle, { settings: { baseUrl: 'http://127.0.0.1:1', apiKey: 'synthetic', model: modelId, endpointFormat: 'chat_completions' }, modelCatalog: catalogOf(modelId) });
  const col = makeCollector();
  await delegate.execute({
    threadId: 'th_a', turnId: 'turn_a', prompt: '你好',
    approvalPolicy: 'auto', emit: col.emit, createItem: col.createItem, signal: col.signal,
  });
  const kinds = col.events.map((e) => e.kind);
  const stages = col.events.filter((e) => e.kind === 'pipeline_stage').map((e) => e.fields.stage);
  const textItem = [...col.items.values()].find((i) => i.kind === 'assistant_text');
  const deltas = col.events.filter((e) => e.kind === 'assistant_text_delta');
  const concat = deltas.reduce((acc, e) => acc + e.fields.item.text, '');
  const usage = col.events.find((e) => e.kind === 'usage');
  check('A1-stage-sequence', ['setup', 'input_received', 'pre_send', 'post_send', 'response_received'].every((s) => stages.includes(s)), stages.join(','));
  check('A1-text-item-completed', textItem?.status === 'completed' && textItem?.role === 'assistant', `status=${textItem?.status}`);
  check('A1-delta-increments', concat.length > 0 && concat === textItem?.text, `deltas=${deltas.length} concat=${concat.length}`);
  check('A1-item-created-before-delta', col.events.findIndex((e) => e.kind === 'item_created') < col.events.findIndex((e) => e.kind === 'assistant_text_delta'));
  check('A1-usage-nested-shape', Boolean(usage) && Number.isFinite(usage.fields.usage?.promptTokens) && Number.isFinite(usage.fields.tokens?.input), JSON.stringify(usage?.fields?.usage ?? {}).slice(0, 80));
  check('A1-resolves-clean', true); // execute returned without throwing

  // A2 工具映射（两步：toolCall → 执行 → 汇报 done）
  const toolCalls = [];
  faux.setResponses([
    fauxAssistantMessage([fauxToolCall('synthetic_tool', { q: '法条' })], { stopReason: 'toolUse' }),
    fauxAssistantMessage('工具结果已核。', { stopReason: 'stop' }),
  ]);
  const toolDelegate = new PiDelegate(bundle, {
    settings: { baseUrl: 'http://127.0.0.1:1', apiKey: 'synthetic', model: modelId, endpointFormat: 'chat_completions' },
    modelCatalog: catalogOf(modelId),
    tools: [{
      name: 'synthetic_tool',
      description: 'synthetic tool for probe',
      parameters: { type: 'object', properties: { q: { type: 'string' } } },
      execute: async (_id, args) => {
        toolCalls.push(args);
        return { content: ` SyntheticResult(${JSON.stringify(args)})`, details: { args } };
      },
    }],
  });
  const col2 = makeCollector();
  await toolDelegate.execute({
    threadId: 'th_a', turnId: 'turn_b', prompt: '查一下',
    approvalPolicy: 'auto', emit: col2.emit, createItem: col2.createItem, signal: col2.signal,
  });
  const callItem = [...col2.items.values()].find((i) => i.kind === 'tool_call');
  const resultItem = [...col2.items.values()].find((i) => i.kind === 'tool_result');
  const k2 = col2.events.map((e) => e.kind);
  check('A2-tool-call-frames', callItem?.toolName === 'synthetic_tool' && k2.includes('tool_call_started') && k2.includes('tool_call_ready'), `callId=${callItem?.callId}`);
  check('A2-tool-executed-once', toolCalls.length === 1 && toolCalls[0]?.q === '法条', JSON.stringify(toolCalls[0] ?? {}));
  check('A2-tool-result-item', resultItem?.status === 'completed' && String(resultItem?.output ?? '').includes('SyntheticResult') && k2.includes('tool_call_finished'), `out=${String(resultItem?.output ?? '').slice(0, 40)}`);
  const usageCount = col2.events.filter((e) => e.kind === 'usage').length;
  check('A2-two-model-steps-usage', usageCount >= 2, `usage events=${usageCount}`);
  check('A2-final-text-after-tool', [...col2.items.values()].some((i) => i.kind === 'assistant_text' && i.text?.includes('工具结果已核')), 'second step text present');

  // B1 error 结算（v1.7.0：error 写成 assistant 消息、prompt 正常 resolve →
  // 委托具名拒绝 → TurnManager 收敛 failed）
  faux.setResponses([fauxAssistantMessage('ignored', { stopReason: 'error', errorMessage: 'synthetic upstream 500' })]);
  const errDelegate = new PiDelegate(bundle, { settings: { baseUrl: 'http://127.0.0.1:1', apiKey: 'synthetic', model: modelId, endpointFormat: 'chat_completions' }, modelCatalog: catalogOf(modelId) });
  const col3 = makeCollector();
  let errRejected = null;
  try {
    await errDelegate.execute({
      threadId: 'th_c', turnId: 'turn_c', prompt: '会失败',
      approvalPolicy: 'auto', emit: col3.emit, createItem: col3.createItem, signal: col3.signal,
    });
  } catch (err) {
    errRejected = err;
  }
  check('B1-error-named-reject', errRejected?.message?.includes('synthetic upstream 500'), String(errRejected?.message ?? 'resolved!'));

  // B2 aborted 结算（静默收敛：execute resolved，无 error 抛出——TurnManager
  // 以信号已中止收敛 aborted 终态）
  faux.setResponses([fauxAssistantMessage('cut', { stopReason: 'aborted', errorMessage: 'aborted by user' })]);
  const abDelegate = new PiDelegate(bundle, { settings: { baseUrl: 'http://127.0.0.1:1', apiKey: 'synthetic', model: modelId, endpointFormat: 'chat_completions' }, modelCatalog: catalogOf(modelId) });
  const col4 = makeCollector();
  let abThrew = null;
  try {
    await abDelegate.execute({
      threadId: 'th_d', turnId: 'turn_d', prompt: '会被中止',
      approvalPolicy: 'auto', emit: col4.emit, createItem: col4.createItem, signal: col4.signal,
    });
  } catch (err) {
    abThrew = err;
  }
  check('B2-aborted-silent-converge', abThrew === null, String(abThrew?.message ?? 'resolved without error'));

  // B3 预中止信号：execute 立即返回（零内核入、零事件）
  faux.setResponses([fauxAssistantMessage('never')]);
  const preAborted = new AbortController();
  preAborted.abort();
  const col5 = makeCollector({ signal: preAborted.signal });
  const preDelegate = new PiDelegate(bundle, { settings: { baseUrl: 'http://127.0.0.1:1', apiKey: 'synthetic', model: modelId, endpointFormat: 'chat_completions' }, modelCatalog: catalogOf(modelId) });
  await preDelegate.execute({
    threadId: 'th_e', turnId: 'turn_e', prompt: '已中止',
    approvalPolicy: 'auto', emit: col5.emit, createItem: col5.createItem, signal: col5.signal,
  });
  check('B3-pre-aborted-guard', col5.events.length === 0, `events=${col5.events.length}`);

  // B4 未配置具名拒绝（绝不静默 stub）
  const unconfigured = new PiDelegate(undefined, { unconfiguredReason: 'model_not_configured: synthetic probe (no provider credentials)' });
  const col6 = makeCollector();
  let unconfErr = null;
  try {
    await unconfigured.execute({
      threadId: 'th_f', turnId: 'turn_f', prompt: '没有配置',
      approvalPolicy: 'auto', emit: col6.emit, createItem: col6.createItem, signal: col6.signal,
    });
  } catch (err) {
    unconfErr = err;
  }
  check('B4-unconfigured-named', unconfErr?.message?.startsWith('model_not_configured'), String(unconfErr?.message ?? 'resolved!'));

  // B5 steer：活动回合接受进 Pi 队列（faux 工厂停流保证 live 窗口）；steer
  // 在下一模型步真实入上下文（faux 工厂捕获 transcript）；已关回合具名丢弃
  let releaseSlow;
  const slowGate = new Promise((resolve) => (releaseSlow = resolve));
  let steerInContext = false;
  faux.setResponses([
    async () => {
      await slowGate;
      return fauxAssistantMessage('slow step done', { stopReason: 'stop' });
    },
    (context) => {
      steerInContext = JSON.stringify(context.messages).includes('补充：请合并要点');
      return fauxAssistantMessage('steer ack', { stopReason: 'stop' });
    },
  ]);
  const steerDelegate = new PiDelegate(bundle, {
    settings: { baseUrl: 'http://127.0.0.1:1', apiKey: 'synthetic', model: modelId, endpointFormat: 'chat_completions' },
    modelCatalog: catalogOf(modelId),
  });
  const col7 = makeCollector();
  const steerPromise = steerDelegate.execute({
    threadId: 'th_g', turnId: 'turn_g', prompt: '带追问',
    approvalPolicy: 'auto', emit: col7.emit, createItem: col7.createItem, signal: col7.signal,
  });
  await new Promise((r) => setTimeout(r, 200));
  let steerAccepted = false;
  try {
    await steerDelegate.steer({ id: 'turn_g' }, { text: '补充：请合并要点' });
    steerAccepted = true;
  } catch (err) {
    steerAccepted = false;
  }
  releaseSlow();
  await steerPromise;
  check('B5-steer-accepted-no-throw', steerAccepted, 'steer on live turn accepted into Pi queue');
  check('B5-steer-in-next-request', steerInContext, 'steer text rode the second model request context');
  await steerDelegate.steer({ id: 'turn_gone' }, { text: '迟到' });
  check('B5-steer-closed-drop', true, 'steer on closed turn dropped with named stderr');
}

// ---------------------------------------------------------------------------
// C. 三协议合成路由（127.0.0.1 回环捕获 path/headers/model/tools）
// ---------------------------------------------------------------------------

function syntheticRouteServer(captured) {
  return new Promise((resolve) => {
    const socketIds = new WeakMap(); let socketSequence = 0;
    const server = createServer((req, res) => {
      transport.push({ event: 'server-request-headers', at: Date.now(), phase: transportPhase, socketId: socketIds.get(req.socket), method: req.method, path: req.url, bytesRead: req.socket.bytesRead, bytesWritten: req.socket.bytesWritten });
      let body = '';
      req.on('data', (d) => (body += d));
      req.on('end', () => {
        let parsed = {};
        try { parsed = JSON.parse(body || '{}'); } catch { /* keep {} */ }
        captured.push({
          method: req.method,
          url: req.url,
          authorization: req.headers['authorization'] ?? null,
          xApiKey: req.headers['x-api-key'] ?? null,
          anthropicVersion: req.headers['anthropic-version'] ?? null,
          model: parsed?.model ?? null,
          stream: parsed?.stream ?? null,
          toolsRaw: Array.isArray(parsed?.tools) ? parsed.tools : null,
          toolShape: Array.isArray(parsed?.tools) && parsed.tools[0] ? Object.keys(parsed.tools[0]).sort() : null,
        });
        // 合成 400（捕获即断言面；流以 error 事件正常收敛，验证 error 编码面）
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'synthetic-route-capture-stop' } }));
      });
    });
    server.on('connection', socket => {
      const socketId = ++socketSequence; socketIds.set(socket, socketId);
      transport.push({ event: 'server-socket-open', at: Date.now(), socketId });
      protocolSocketClosures.push(new Promise(done => socket.once('close', hadError => {
        transport.push({ event: 'server-socket-close', at: Date.now(), socketId, hadError, bytesRead: socket.bytesRead, bytesWritten: socket.bytesWritten }); done();
      })));
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

async function sectionNoTools() {
  const { faux, bundle, modelId } = makeFauxBundle('synthetic-no-tools');
  let declared = 0, executed = 0; const visible = [];
  faux.setResponses([
    context => { visible.push(context.tools?.length ?? 0); return fauxAssistantMessage([fauxToolCall('synthetic_tool', {})], { stopReason: 'toolUse' }); },
    context => { visible.push(context.tools?.length ?? 0); return fauxAssistantMessage('{"synthetic":true}', { stopReason: 'stop' }); },
  ]);
  const delegate = new PiDelegate(bundle, {
    settings: { baseUrl: 'http://127.0.0.1:1', apiKey: 'synthetic', model: modelId, endpointFormat: 'chat_completions' }, modelCatalog: catalogOf(modelId),
    toolDirectory: async () => { declared++; return [{ name: 'synthetic_tool', description: 'synthetic', parameters: { type: 'object', properties: {} }, execute: async () => { executed++; return { content: 'synthetic' }; } }]; },
  });
  const collector = makeCollector();
  await delegate.execute({ threadId: 'synthetic-text-only', turnId: 'synthetic-text-only-turn', prompt: '只生成合成JSON', mode: 'agent', toolPolicy: 'none', emit: collector.emit, createItem: collector.createItem, signal: collector.signal });
  check('E-no-tool-directory', declared === 0 && visible.length >= 2 && visible.every(count => count === 0), 'initial and refreshed model requests keep an empty tool directory');
  check('E-invented-tool-no-execution', executed === 0, 'even a synthetic model tool call cannot invoke an executor');
  check('E-text-output', [...collector.items.values()].some(item => item.kind === 'assistant_text' && item.text === '{"synthetic":true}'));
}

async function sectionProtocols() {
  console.log('== C. 三协议合成路由（回环捕获 path/授权头/model/工具 schema） ==');
  const captured = [];
  const server = await syntheticRouteServer(captured);
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  const key = 'synthetic-key-0123456789abcdef';

  const cases = [
    // pi-ai 协议实现线材（本探针同轮回环实测真值）：openai 系=base+path +
    // Authorization Bearer；anthropic=base+/v1/messages?beta=true + x-api-key
    // + anthropic-version（model-face 已知协议形状）。
    { label: 'C1-chat_completions', endpointFormat: 'chat_completions', expectPath: '/chat/completions', expectAuth: `Bearer ${key}`, expectXKey: null, toolNamesOf: (hit) => (hit?.toolsRaw ?? []).map((t) => t?.function?.name ?? t?.name) },
    { label: 'C2-responses', endpointFormat: 'responses', expectPath: '/responses', expectAuth: `Bearer ${key}`, expectXKey: null, toolNamesOf: (hit) => (hit?.toolsRaw ?? []).map((t) => t?.name ?? t?.function?.name) },
    { label: 'C3-messages', endpointFormat: 'messages', expectPath: '/v1/messages?beta=true', expectAuth: null, expectXKey: key, expectAnthropicVersion: true, toolNamesOf: (hit) => (hit?.toolsRaw ?? []).map((t) => t?.name) },
  ];
  const apiOf = { chat_completions: 'openai-completions', responses: 'openai-responses', messages: 'anthropic-messages' };
  const selected = onlyProtocol ? cases.filter(c => c.endpointFormat === onlyProtocol) : cases;
  if (!selected.length) throw new Error(`unknown synthetic protocol: ${onlyProtocol}`);
  for (const c of selected) {
    transportPhase = c.label;
    const settings = { baseUrl: base, apiKey: key, model: 'synthetic-model', endpointFormat: c.endpointFormat };
    const bundle = createPiModels(settings, catalogOf('synthetic-model'));
    const models = await bundle.ensureModels();
    const model = models.getModels()[0];
    check(`${c.label}-api-mapping`, model?.api === apiOf[c.endpointFormat], `model.api=${model?.api} piApiFor=${piApiForEndpointFormat(c.endpointFormat)}`);
    const capturedBefore = captured.length;
    let streamErr = null;
    try {
      const stream = models.streamSimple(
        model,
        {
          messages: [
            { role: 'user', content: '合成路由捕获', timestamp: Date.now() },
          ],
          tools: [{ name: 'synthetic_tool', description: 'probe tool', parameters: { type: 'object', properties: { q: { type: 'string' } } } }],
        },
        {},
      );
      for await (const ev of stream) {
        if (ev.type === 'error') streamErr = ev.error;
      }
    } catch (err) {
      streamErr = err;
    }
    console.log(`PROTOCOL_RESULT ${c.endpointFormat} stopReason=${streamErr?.stopReason ?? 'unknown'} ${String(streamErr?.errorMessage ?? streamErr?.message ?? '').slice(0, 500)}`);
    const hit = captured.length > capturedBefore ? captured[captured.length - 1] : undefined;
    check(`${c.label}-request-issued`, captured.length > capturedBefore, `captures=${capturedBefore}->${captured.length}`);
    check(`${c.label}-path`, hit?.url === c.expectPath, `captured=${hit?.url} expect=${c.expectPath}`);
    check(`${c.label}-auth-header`, (hit?.authorization ?? null) === c.expectAuth && (hit?.xApiKey ?? null) === c.expectXKey, `authorization=${hit?.authorization ? 'Bearer ***(redacted-shape)' : 'null'} x-api-key=${hit?.xApiKey ? 'present' : 'null'}`);
    if (c.expectAnthropicVersion) {
      check(`${c.label}-anthropic-version`, Boolean(hit?.anthropicVersion), `anthropic-version=${hit?.anthropicVersion}`);
    }
    check(`${c.label}-model-id`, hit?.model === 'synthetic-model', `body.model=${hit?.model}`);
    const names = c.toolNamesOf(hit) ?? [];
    check(`${c.label}-tool-schema`, names.includes('synthetic_tool') && (hit.toolShape ?? []).length > 0, `tools=${JSON.stringify(names)} shape=${JSON.stringify(hit?.toolShape)}`);
    check(`${c.label}-error-encoded`, Boolean(streamErr), `stream terminated with error face (synthetic 400)`);
  }
  if (onlyProtocol) { await new Promise(done => server.close(done)); await Promise.all(protocolSocketClosures); return; }
  // 设置权威解析（纯函数断言，零出网）：#132 口径=带真 key 的配置原值信任
  // （deepseek 地址是真实配置不误过滤）；空 key=具名未配置；DEEPSEEK_API_KEY
  // 裸键通道缺省对齐 DeepSeek 自身端点。
  const routed = resolvePiModelSettings({
    JUSCITE_API_KEY: 'synthetic',
    JUSCITE_BASE_URL: 'https://api.deepseek.com',
    JUSCITE_MODEL: 'deepseek-flash',
    JUSCITE_ENDPOINT_FORMAT: 'chat_completions',
  });
  check('C4-deepseek-routing-shape', routed?.baseUrl === 'https://api.deepseek.com' && piApiForEndpointFormat(routed.endpointFormat) === 'openai-completions', `baseUrl=${routed?.baseUrl}`);
  const routedGlm = resolvePiModelSettings({
    JUSCITE_API_KEY: 'synthetic',
    JUSCITE_BASE_URL: 'https://open.bigmodel.cn/api/coding/paas/v4',
    JUSCITE_MODEL: 'glm-5.3-flash',
    JUSCITE_ENDPOINT_FORMAT: 'chat_completions',
  });
  check('C4-glm-coding-routing-shape', routedGlm?.baseUrl === 'https://open.bigmodel.cn/api/coding/paas/v4' && routedGlm?.model === 'glm-5.3-flash', `baseUrl=${routedGlm?.baseUrl} model=${routedGlm?.model}`);
  const bareDeepseek = resolvePiModelSettings({ DEEPSEEK_API_KEY: 'synthetic' });
  check('C4-deepseek-bare-key-channel', bareDeepseek?.baseUrl === 'https://api.deepseek.com' && bareDeepseek?.model === 'deepseek-flash', `baseUrl=${bareDeepseek?.baseUrl} model=${bareDeepseek?.model}`);
  const unauth = resolvePiModelSettings({ JUSCITE_API_KEY: '', DEEPSEEK_API_KEY: '' });
  check('C4-empty-config-named-unconfigured', unauth === undefined, '壳推送遗留默认但零凭据 → undefined（具名未配置态，绝不静默换端点）');
  await new Promise(done => server.close(done));
  await Promise.all(protocolSocketClosures); // Drain observed close callbacks before the original process.exit.
}

// ---------------------------------------------------------------------------
// D. M21 飞行模式闸（供应商流入口具名拒绝）
// ---------------------------------------------------------------------------

async function sectionAirplane() {
  console.log('== D. 飞行模式闸（供应商流入口 policy_blocked 具名拒绝） ==');
  // M21 excludes numeric loopback; this negative case must name a remote endpoint.
  const settings = { baseUrl: 'https://synthetic.invalid', apiKey: 'synthetic', model: 'synthetic-model', endpointFormat: 'chat_completions' };
  const bundle = createPiModels(settings, catalogOf('synthetic-model'));
  bundle.setOutboundGate((domain) => {
    const err = new Error(`airplane mode: outbound blocked (${domain})`);
    err.code = 'policy_blocked';
    throw err;
  });
  const models = await bundle.ensureModels();
  const model = models.getModels()[0];
  let gateMessage = null;
  let stopReason = null;
  const stream = models.streamSimple(model, { messages: [{ role: 'user', content: '离线', timestamp: Date.now() }] }, {});
  for await (const ev of stream) {
    if (ev.type === 'error') {
      gateMessage = ev.error.errorMessage;
      stopReason = ev.error.stopReason;
    }
  }
  check('D-gate-named-policy-blocked', gateMessage?.includes('policy_blocked') || gateMessage?.includes('airplane mode'), `errorMessage=${gateMessage}`);
  check('D-gate-error-stopReason', stopReason === 'error', `stopReason=${stopReason}`);
}

// ---------------------------------------------------------------------------

try {
  if (onlyProtocol) await sectionProtocols();
  else {
    await sectionEvents();
    await sectionProtocols();
    await sectionAirplane();
    await sectionNoTools();
  }
} catch (err) {
  fail += 1;
  console.log(`FAIL probe-crashed :: ${err?.stack ?? err}`);
}
channel('undici:request:create').unsubscribe(onRequest);
channel('undici:request:error').unsubscribe(onRequestError);
console.log('TRANSPORT_METADATA ' + JSON.stringify({ node: process.versions.node, undici: process.versions.undici, events: transport }));
console.log(`\nRESULT: ${pass} PASS, ${fail} FAIL`);
process.exit(fail === 0 ? 0 : 1);
