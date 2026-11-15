#!/usr/bin/env node
/**
 * R-06 probe: {env:JUSCITE_PROVIDER_API_KEY} 插值 —— spawn env 缺该变量时内核行为。
 * 用真内核 opencode.exe（serve，零模型调用、零额度）实测三种形态：
 *   1) env 缺失（变量根本不在环境里）
 *   2) env 为空串
 *   3) env 正常（对照）
 * 观测：serve 是否起得来（/global/health）、stderr 是否报错、/config/providers
 * 里 apiKey 的最终形态（插值结果还是字面量残留）。
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const BIN = join(ROOT, 'packaging/out/app-dir/resources/app/bin/opencode.exe'); // 仓内唯一内核二进制（runtime/vendor 不存在）
if (!existsSync(BIN)) { console.error('FAIL: opencode.exe not found at', BIN); process.exit(1); }

const PASSWORD = 'probe-pw-1234567890';
function writeCfg(dir) {
  const cfg = {
    $schema: 'https://opencode.ai/config.json',
    permission: { external_directory: { '*': 'allow' } },
    tools: { bash: false, edit: false, write: false, apply_patch: false },
    model: 'glm-coding-plan/glm-5.3-flash',
    provider: {
      'glm-coding-plan': {
        npm: '@ai-sdk/openai-compatible',
        options: { baseURL: 'https://open.bigmodel.cn/api/coding/paas/v4', apiKey: '{env:JUSCITE_TEST_MISSING_VAR}', headerTimeout: false, chunkTimeout: false },
        models: { 'glm-5.3-flash': { limit: { context: 200000, output: 32768 } } },
      },
    },
    mcp: {},
  };
  const cfgPath = join(dir, 'opencode.json');
  writeFileSync(cfgPath, JSON.stringify(cfg, null, 2), 'utf8');
  return cfgPath;
}

async function runCase(name, envValue) {
  const dir = join(tmpdir(), `juscite-recheck-env-${name}-${Date.now()}`);
  for (const sub of ['config', 'data', 'cache', 'state']) mkdirSync(join(dir, sub), { recursive: true });
  const cfgPath = writeCfg(dir);
  const port = 18755 + Math.floor(Math.random() * 20);
  const env = {
    ...process.env, // 完整 env（Bun 产物对剥离 env 敏感，首轮实测最小 env 起不来）
    XDG_CONFIG_HOME: join(dir, 'config'),
    XDG_DATA_HOME: join(dir, 'data'),
    XDG_CACHE_HOME: join(dir, 'cache'),
    XDG_STATE_HOME: join(dir, 'state'),
    OPENCODE_CONFIG: cfgPath,
    OPENCODE_SERVER_PASSWORD: PASSWORD,
  };
  if (envValue !== undefined) env.JUSCITE_TEST_MISSING_VAR = envValue; // case1: absent; case2: ''; case3: real
  else delete env.JUSCITE_TEST_MISSING_VAR;

  const child = spawn(BIN, ['serve', '--hostname', '127.0.0.1', '--port', String(port)], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  let stdoutTail = '';
  child.stderr.on('data', (d) => (stderr += String(d)));
  child.stdout.on('data', (d) => (stdoutTail = (stdoutTail + String(d)).slice(-500)));
  const base = `http://127.0.0.1:${port}`;
  const auth = { authorization: `Basic ${Buffer.from(`opencode:${PASSWORD}`).toString('base64')}` };

  let healthy = null, version = null, providers = null, providersRaw = null;
  let healthNoAuth = 'n/a';
  const t0 = Date.now();
  while (Date.now() - t0 < 15000) {
    try {
      const h0 = await fetch(`${base}/global/health`, { signal: AbortSignal.timeout(1500) });
      healthNoAuth = String(h0.status); // 事实：本内核 /global/health 无鉴权 401
      const h = await fetch(`${base}/global/health`, { headers: auth, signal: AbortSignal.timeout(1500) });
      if (h.ok) {
        const b = await h.json();
        healthy = b.healthy === true; version = b.version;
        break;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 400));
  }
  if (healthy) {
    try {
      const p = await fetch(`${base}/config/providers`, { headers: auth, signal: AbortSignal.timeout(3000) });
      providersRaw = `${p.status}`;
      providers = await p.json().catch(() => null);
    } catch (e) { providersRaw = `ERR ${String(e).slice(0, 80)}`; }
  }
  // 提取 apiKey 形态（不打真 key——本探针的 key 是合成 marker）
  let apiKeyShape = '(providers endpoint unavailable)';
  if (providers) {
    // 只做形态分类，绝不打印原值（providers 载荷可能含环境注入的真实 key）
    const mine = Array.isArray(providers.providers) ? providers.providers.find((p) => p.id === 'glm-coding-plan') : null;
    const opts = mine?.options ?? {};
    const v = String(opts.apiKey ?? mine?.key ?? '');
    apiKeyShape =
      v === '' ? '<empty string>' :
      v === '{env:JUSCITE_TEST_MISSING_VAR}' ? '<literal {env:...} unresolved>' :
      v === 'MARKER-KEY-abcdef0123456789' ? '<interpolated: env value>' :
      mine ? `<other shape, len=${v.length}>` : '(our provider absent from payload)';
  }
  console.log(`case "${name}": healthy=${healthy} version=${version} healthNoAuth=${healthNoAuth} providersHTTP=${providersRaw}`);
  console.log(`  stderr(tail): ${JSON.stringify(stderr.slice(-300))}`);
  console.log(`  stdout(tail): ${JSON.stringify(stdoutTail.slice(-200))}`);
  console.log(`  apiKey shape: ${apiKeyShape}`);
  child.kill('SIGKILL');
  await new Promise((r) => setTimeout(r, 300));
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
}

await runCase('absent', undefined);
await runCase('empty', '');
await runCase('present', 'MARKER-KEY-abcdef0123456789');
console.log('DONE');
process.exit(0);
