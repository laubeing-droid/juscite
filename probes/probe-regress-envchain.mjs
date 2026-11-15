#!/usr/bin/env node
/**
 * probe-regress-envchain - KEY 通道三环优先级 + 全等哨兵 + {env:} 插值（防复发回归，必须跑绿）。
 *
 * 修复档案（improvement-log 2026-11-14 两轮）：
 *   - 三环失配：JUSCITE_API_KEY > DEEPSEEK_API_KEY > OPENCODE_PROVIDER_API_KEY > .env
 *   - 壳遗留默认值哨兵：JUSCITE_BASE_URL='https://api.deepseek.com' /
 *     JUSCITE_MODEL='deepseek-flash' 两个全等串视为未设置（智谱默认兜底）
 *   - apiKey 落盘一律 {env:JUSCITE_PROVIDER_API_KEY} 间接引用，spawn env 注入真值
 *
 * 探针手法（零额度）：假内核（node 脚本，healthy 模式）承接 sidecar spawn，
 * dump.json 捕获其实收 env；<dataDir>/opencode/opencode.json 是配置落盘事实。
 * 断言全部绑 exit code。
 */
import { existsSync, readFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { spawnRt, waitReady, req, sleep, cleanupRt, seedFakeKernel, makeChecks } from './rig.mjs';

const execFileP = promisify(execFile);
const killPid = (pid) => execFileP('taskkill.exe', ['/PID', String(pid), '/F']).catch(() => {});
const { check, finish } = makeChecks();

// env names that participate in the resolution chain - every case pins ALL of
// them ('' blocks both parent-env inheritance and runtime/.env loading)
const CHAIN_VARS = ['JUSCITE_API_KEY', 'DEEPSEEK_API_KEY', 'OPENCODE_PROVIDER_API_KEY', 'JUSCITE_BASE_URL', 'JUSCITE_MODEL', 'OPENCODE_MODEL', 'OPENCODE_PROVIDER_BASE_URL'];

async function runCase(name, caseEnv, { expectDelegate, expectKey, expectBaseUrl, expectModel } = {}) {
  const port = 18921 + Math.floor(Math.random() * 3);
  const dataDir = undefined; // spawnRt makes a temp dir
  const rt = spawnRt({ port, extraEnv: { JUSCITE_DELEGATE: '', JUSCITE_OPENCODE_BIN: process.execPath, ...Object.fromEntries(CHAIN_VARS.map((v) => [v, ''])), ...caseEnv } });
  const ready = await waitReady(rt);
  const { dumpPath } = seedFakeKernel(rt.dataDir);
  let dump = null;
  let config = null;
  let kernelPid = null;
  try {
    if (!ready) throw new Error('runtime not ready');
    const delegateLine = rt.stderr.includes('delegate=opencode') ? 'opencode' : rt.stderr.includes('delegate=stub') ? 'stub' : 'unknown';
    check(`env-${name}-delegate`, `delegate 选择符合预期(${expectDelegate})`, delegateLine === expectDelegate, `stderr=${rt.stderr.split('\n')[0]}`);

    if (expectDelegate === 'opencode') {
      const th = await req(rt, '/v1/threads', { method: 'POST', body: { title: name } });
      await req(rt, `/v1/threads/${th.json.id}/turns`, { method: 'POST', body: { prompt: 'hi' } });
      // fake kernel spawns + writes dump.json
      const t0 = Date.now();
      while (!existsSync(dumpPath) && Date.now() - t0 < 15000) await sleep(200);
      if (!existsSync(dumpPath)) throw new Error('fake kernel dump never appeared');
      dump = JSON.parse(readFileSync(dumpPath, 'utf8'));
      kernelPid = dump.pid;
      // config written by the sidecar before spawn
      const cfgPath = `${rt.dataDir}/opencode/opencode.json`;
      const t1 = Date.now();
      while (!existsSync(cfgPath) && Date.now() - t1 < 5000) await sleep(100);
      config = JSON.parse(readFileSync(cfgPath, 'utf8'));
      const provider = config.provider?.['glm-coding-plan'] ?? {};
      check(`env-${name}-key`, `三环解析出的 key 经 spawn env 注入内核（${expectKey}）`,
        dump.env.JUSCITE_PROVIDER_API_KEY === expectKey, `kernel got=${JSON.stringify(dump.env.JUSCITE_PROVIDER_API_KEY)}`);
      if (expectBaseUrl) check(`env-${name}-baseUrl`, `baseURL=${expectBaseUrl}（哨兵/覆盖语义正确）`,
        provider.options?.baseURL === expectBaseUrl, `config baseURL=${JSON.stringify(provider.options?.baseURL)}`);
      if (expectModel) check(`env-${name}-model`, `model=${expectModel}`,
        config.model === `glm-coding-plan/${expectModel}` && Object.keys(provider.models ?? {})[0] === expectModel, `config model=${JSON.stringify(config.model)}`);
      check(`env-${name}-noliteral`, '落盘 apiKey 是 {env:} 间接引用，无字面量',
        provider.options?.apiKey === '{env:JUSCITE_PROVIDER_API_KEY}' && !JSON.stringify(config).includes(expectKey ?? '__no_key__'),
        `apiKey=${JSON.stringify(provider.options?.apiKey)}`);
    } else {
      // stub: sidecar must never spawn -> no dump file
      const th = await req(rt, '/v1/threads', { method: 'POST', body: { title: name } });
      const turn = await req(rt, `/v1/threads/${th.json.id}/turns`, { method: 'POST', body: { prompt: 'hi' } });
      await sleep(1500);
      check(`env-${name}-nosidecar`, '无 key → stub delegate，sidecar 不拉起（无 dump 文件）',
        turn.status === 200 && !existsSync(dumpPath), `turn=${turn.status} dump=${existsSync(dumpPath)}`);
    }
  } catch (err) {
    check(`env-${name}-case`, `case ${name} 执行完整`, false, String(err).slice(0, 200));
  } finally {
    cleanupRt(rt);
    if (kernelPid) await killPid(kernelPid);
    await sleep(250);
  }
}

// 1: JUSCITE_API_KEY wins over the other two rings
await runCase('ring1', { JUSCITE_API_KEY: 'mk-juscite-ring1', DEEPSEEK_API_KEY: 'mk-deep-ring1', OPENCODE_PROVIDER_API_KEY: 'mk-opencode-ring1' },
  { expectDelegate: 'opencode', expectKey: 'mk-juscite-ring1', expectBaseUrl: 'https://open.bigmodel.cn/api/coding/paas/v4', expectModel: 'glm-5.3-flash' });
// 2: DEEPSEEK_API_KEY ranks second
await runCase('ring2', { DEEPSEEK_API_KEY: 'mk-deep-ring2', OPENCODE_PROVIDER_API_KEY: 'mk-opencode-ring2' },
  { expectDelegate: 'opencode', expectKey: 'mk-deep-ring2' });
// 3: OPENCODE_PROVIDER_API_KEY ranks third
await runCase('ring3', { OPENCODE_PROVIDER_API_KEY: 'mk-opencode-ring3' },
  { expectDelegate: 'opencode', expectKey: 'mk-opencode-ring3' });
// 4: no key anywhere -> stub
await runCase('nokey', {}, { expectDelegate: 'stub' });
// 5: legacy shell-default sentinels are treated as unset (coding defaults apply)
await runCase('sentinel', { JUSCITE_API_KEY: 'mk-sentinel', JUSCITE_BASE_URL: 'https://api.deepseek.com', JUSCITE_MODEL: 'deepseek-flash' },
  { expectDelegate: 'opencode', expectKey: 'mk-sentinel', expectBaseUrl: 'https://open.bigmodel.cn/api/coding/paas/v4', expectModel: 'glm-5.3-flash' });
// 6: real (non-sentinel) values pass through untouched
await runCase('override', { JUSCITE_API_KEY: 'mk-override', JUSCITE_BASE_URL: 'https://example.test/v1', JUSCITE_MODEL: 'custom-model-x' },
  { expectDelegate: 'opencode', expectKey: 'mk-override', expectBaseUrl: 'https://example.test/v1', expectModel: 'custom-model-x' });

process.exit(finish('probe-regress-envchain'));
