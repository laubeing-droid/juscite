#!/usr/bin/env node
/**
 * probe-a1-model-face — A1 模型目录族守卫（2026-11-17，业主 ISSUES-04/05/06）。
 *
 * 洞（装机实证）：壳把设置页「默认模型」残留（"gpt-5-6-sol"）经 JUSCITE_MODEL
 * 原样传入 runtime → serve-entry 直接采用了它 → 内核 config.model =
 * glm-coding-plan/gpt-5-6-sol → 每个缺省模型回合都死于智谱 400 1211 模型不存在。
 *
 * 修法：serve-entry 按 baseURL 识别供应商身份（open.bigmodel.cn → 智谱编码计划），
 * 非「现行型号集」内的配置值钳到该供应商已验证缺省（带具名 stderr 注记，绝不静默）；
 * 未知供应商（自建网关）保持今天信任行为不变；JUSCITE_MODEL_PRO/FLASH 显式覆盖不受影响。
 *
 * 断言面：
 *   A. 残留钳制：JUSCITE_MODEL=gpt-5-6-sol → servedModel=glm-5.3-flash、
 *      目录 entries 只含现行型号、stderr 具名注记、/v1/runtime/models 干净面
 *   B. 现行值透传：JUSCITE_MODEL=glm-5.3 → 不钳（透传），entries 含它
 *   C. 未知供应商不钳：baseURL=自建网关 + 残留值 → 透传（信任行为不变）
 *   D. 显式覆盖不受影响：JUSCITE_MODEL_PRO 自定义值原样进目录（b7-models 口径不回退）
 *   E. 单元面：clampProviderModel / providerIdentityForBaseUrl / resolveSelectionModel
 *      残留 id / threadModelFace 旧行（直接 import dist 模块断言）
 * 运行：node probes/probe-a1-model-face.mjs（hermes node22 口径）
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { spawnRt, waitReady, req, cleanupRt, makeChecks, sleep, REPO_ROOT } from './rig.mjs';

const { check, finish } = makeChecks();

// ---- E. 单元面（直接 import dist 模块——A1 逻辑的真源断言）
const modelFace = await import(pathToFileURL(REPO_ROOT + '/runtime/dist/server/model-face.js').href);
{
  const zhipu = modelFace.providerIdentityForBaseUrl('https://open.bigmodel.cn/api/coding/paas/v4');
  check('E1', '供应商身份识别：open.bigmodel.cn → zhipu-coding-plan', zhipu?.name === 'zhipu-coding-plan', String(zhipu?.name));
  check('E2', '未知供应商 → undefined（不套钳制表）', modelFace.providerIdentityForBaseUrl('https://llm.self-hosted.lan/v1') === undefined);
  const r1 = modelFace.clampProviderModel('gpt-5-6-sol', zhipu);
  check('E3', '残留值钳到已验证缺省 glm-5.3-flash', r1.model === 'glm-5.3-flash' && r1.clamped === true, JSON.stringify(r1));
  const r2 = modelFace.clampProviderModel('glm-5.3', zhipu);
  check('E4', '现行值透传不钳', r2.model === 'glm-5.3' && r2.clamped === false, JSON.stringify(r2));
  const r3 = modelFace.clampProviderModel('whatever-x', undefined);
  check('E5', '未知供应商透传（信任行为不变）', r3.model === 'whatever-x' && r3.clamped === false, JSON.stringify(r3));
  const cat = modelFace.resolveModelCatalog('glm-5.3-flash');
  check('E6', '目录只含现行型号（2 条：primary+pro）', cat.entries.length === 2 && !cat.entries.some((m) => /4\.5|4\.6|4\.7|5\.1|5\.2|flashx/i.test(m)), JSON.stringify(cat.entries));
  check('E7', '选择钳制：残留 id → primary（内核永不收到目录外 id）', modelFace.resolveSelectionModel('gpt-5-6-sol', cat) === 'glm-5.3-flash');
  check('E8', '线程面钳制：遗留行 glm-4-air → primary（BH-15 口径保持）', modelFace.threadModelFace('glm-4-air', cat) === 'glm-5.3-flash');
}

// ---- 运行时面
const PORT_A = 18971;
try {
  // A. 残留钳制（装机实况复现：JUSCITE_MODEL=gpt-5-6-sol）
  const rtA = spawnRt({ port: PORT_A, extraEnv: { JUSCITE_MODEL: 'gpt-5-6-sol' } });
  try {
    await waitReady(rtA);
    await sleep(200);
    const info = await req(rtA, '/v1/runtime/info');
    const m = info.json?.models ?? {};
    check('A-clamp', '残留 JUSCITE_MODEL=gpt-5-6-sol → 诚实目录面 primary 钳 glm-5.3-flash（info.model 保留原始镜像供壳比对，契约不动）',
      info.json?.models?.primary === 'glm-5.3-flash', `models.primary=${info.json?.models?.primary}`);
    check('A-entries', '目录 entries 只含现行型号（无 gpt-5-6-sol）',
      Array.isArray(m.entries) && m.entries.length === 2 && !m.entries.includes('gpt-5-6-sol'), JSON.stringify(m.entries));
    check('A-note', 'stderr 具名钳制注记（绝不静默）', /settings residue guard, A1/.test(rtA.stderr), (rtA.stderr.split('\n').find((l) => l.includes('residue')) ?? '').slice(0, 140));
    const models = await req(rtA, '/v1/runtime/models');
    check('A-models', '/v1/runtime/models 目录面干净（catalog.entries 2 条现行）',
      Array.isArray(models.json?.catalog?.entries) && models.json.catalog.entries.length === 2, JSON.stringify(models.json?.catalog?.entries));
  } finally {
    cleanupRt(rtA);
  }

  // B. 现行值透传
  const rtB = spawnRt({ port: PORT_A + 1, extraEnv: { JUSCITE_MODEL: 'glm-5.3' } });
  try {
    await waitReady(rtB);
    await sleep(200);
    const info = await req(rtB, '/v1/runtime/info');
    check('B-pass', '现行值 glm-5.3 透传（诚实目录面 primary=glm-5.3，无钳制注记）',
      info.json?.models?.primary === 'glm-5.3' && !/settings residue guard/.test(rtB.stderr), `models.primary=${info.json?.models?.primary}`);
  } finally {
    cleanupRt(rtB);
  }

  // C. 未知供应商不钳
  const rtC = spawnRt({ port: PORT_A + 2, extraEnv: {
    JUSCITE_MODEL: 'whatever-x',
    JUSCITE_BASE_URL: 'https://llm.self-hosted.lan/v1',
    JUSCITE_API_KEY: 'mk-probe-a1',
  } });
  try {
    await waitReady(rtC);
    await sleep(200);
    const info = await req(rtC, '/v1/runtime/info');
    check('C-unknown', '未知供应商（自建网关）+ 任意模型 → 透传不钳', info.json?.model === 'whatever-x', `model=${info.json?.model}`);
  } finally {
    cleanupRt(rtC);
  }

  // D. 显式覆盖不受影响（b7-models A8 口径回访）
  const rtD = spawnRt({ port: PORT_A + 3, extraEnv: { JUSCITE_MODEL: '', JUSCITE_MODEL_PRO: 'glm-5.2' } });
  try {
    await waitReady(rtD);
    await sleep(200);
    const models = await req(rtD, '/v1/runtime/models');
    const cat = models.json?.catalog ?? {};
    check('D-override', '显式 JUSCITE_MODEL_PRO 覆盖原样进目录（pro=glm-5.2，b7 口径）',
      cat.pro === 'glm-5.2' && Array.isArray(cat.entries) && cat.entries.includes('glm-5.2'), JSON.stringify(cat));
  } finally {
    cleanupRt(rtD);
  }
} catch (err) {
  check('RUNTIME', 'HTTP 面执行完整', false, String(err).slice(0, 300));
}

process.exit(finish('probe-a1-model-face'));
