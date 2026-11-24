#!/usr/bin/env node
/**
 * probe-69-mcp-kv-id-uniqueness — PIT #69（RV-22）票面验收：MCP 自定义
 * header 与 env 字段 id 不再同毫秒碰撞，值不再互相覆盖。
 *
 * 票面判定（复现锚 L2A-09）：
 *   ①原 normalizeKv 两桶各自独立 `f<Date.now 基36><桶内下标>` 造 id，无
 *     header/env 命名空间——同一请求两次同步调用在同毫秒时 header[0]/env[0]
 *     同 id；合并 values 时 env 覆盖 header；secretValues 同键互覆；
 *   ②复现：Date.now 固定 1795219200000，header X-Test=HEADER_CANARY、
 *     env DEMO_VAR=ENV_CANARY → 两 spec.id 均 fmwpn5s000，存储只剩
 *     ENV_CANARY，GET 的 header.value 亦变 ENV_CANARY；
 *   ③处置要求：字段 id 用跨 header/env 统一唯一 id 源（或组别前缀）；更新中
 *     复用既有 secret id 时仍保证唯一；回滚不按冲突 id 猜测原值（提示用户
 *     重填已丢失配置）。
 *
 * 修法（runtime/src/modules/mcp-center.ts）：同请求两桶共用一个 KvIdSource
 * （递增同序列，跨桶不重号）；新生成 id 避开既占 id 集（PATCH 传 cur 两桶
 * 全部 spec id——跨调用同毫秒撞旧 id 不可达，PATCH 重生成桶顺带脱离受损行
 * 的跨桶同 id）；reuse 既有 secret id 原样沿用（keychain 锚不变）；历史受损
 * 行不猜测回滚（票面口径）。
 *
 * 被测面：HEAD 源码临时 tsc 构建 → 真编译产物 mountMcpCenterModule 进程内
 * 挂载（Router 直驱 + host.keychain 内存 stub，probe-51/probe-c3-mcp-center
 * 姿态）。同毫秒条件 = 探针进程内冻结 Date.now（票面复现同款）；合成材料
 * （PROBE-* 假值），零凭据零网络。
 *
 * 运行：node probes/probe-69-mcp-kv-id-uniqueness.mjs（全绿 exit 0；破线 exit 1）
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const { check, finish } = (() => {
  const results = [];
  const check = (id, desc, ok, detail) => {
    results.push({ id, ok });
    console.log(`${ok ? 'PASS' : 'FAIL'} [${id}] ${desc}${detail !== undefined ? ` :: ${detail}` : ''}`);
    return ok;
  };
  const finish = (label) => {
    const failed = results.filter((r) => !r.ok);
    console.log(failed.length === 0 ? `\n${label}: ALL PASS (${results.length} checks)` : `\n${label}: ${failed.length} FAILED of ${results.length}`);
    return failed.length === 0 ? 0 : 1;
  };
  return { check, finish };
})();

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const RUNTIME = join(REPO_ROOT, 'runtime');
const RT_TSC = join(RUNTIME, 'node_modules', 'typescript', 'bin', 'tsc');
const RT_BUILD = join(RUNTIME, `.probe-dist-69-${process.pid}`);
const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };

// ---------------------------------------------------------------------------
// 1) HEAD 源码临时 tsc 构建
// ---------------------------------------------------------------------------
console.log('== 1) fresh tsc build of HEAD runtime source ==');
if (!existsSync(RT_TSC)) { console.error('FAIL: runtime typescript missing'); process.exit(1); }
const build = spawnSync(process.execPath, [RT_TSC, '-p', join(RUNTIME, 'tsconfig.json'), '--outDir', RT_BUILD], {
  cwd: RUNTIME, encoding: 'utf8', timeout: 300_000
});
if (!check('build/fresh', 'HEAD runtime 临时 tsc 构建成功（exit 0）', build.status === 0, build.stderr?.slice(0, 600))) {
  try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ }
  process.exit(finish('probe-69-mcp-kv-id-uniqueness'));
}
process.on('exit', () => { try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ } });

const { Router } = await import(pathToFileURL(join(RT_BUILD, 'server', 'router.js')).href);
const { mountMcpCenterModule } = await import(pathToFileURL(join(RT_BUILD, 'modules', 'mcp-center.js')).href);
check('boot/import', '真编译产物 router.js + mcp-center.js 导入成功', typeof Router === 'function' && typeof mountMcpCenterModule === 'function');

const createRequire = (await import('node:module')).createRequire;
const Database = createRequire(join(RUNTIME, 'package.json'))('better-sqlite3');
check('boot/abi', 'better-sqlite3 经 hermes node 可加载（ABI 归一口径）', typeof Database === 'function');

const SYNTH = mkdtempSync(join(tmpdir(), 'juscite-probe-69-'));
process.on('exit', () => { try { rmSync(SYNTH, { recursive: true, force: true }); } catch { /* best effort */ } });
mkdirSync(join(SYNTH, 'modules'), { recursive: true });

const HEADER_CANARY = 'HEADER_CANARY_69';
const ENV_CANARY = 'ENV_CANARY_69';
const SEC_H = 'PROBE-SEC-HEADER-69';
const SEC_E = 'PROBE-SEC-ENV-69';
const FROZEN_MS = 1795219200000; // 票面复现同款固定毫秒

const makeKeychain = () => {
  const m = new Map();
  return {
    get: async (name) => (m.has(name) ? m.get(name) : null),
    set: async (name, value) => { m.set(name, value); },
    delete: async (name) => { m.delete(name); },
    has: (name) => m.has(name),
    size: () => m.size,
    keys: () => [...m.keys()],
  };
};

const mountCenter = (dbName) => {
  const keychain = makeKeychain();
  const router = new Router();
  const mcp = mountMcpCenterModule(router, { dbPath: join(SYNTH, 'modules', dbName) });
  mcp.setKeychain(keychain);
  mcp.setAuditAppend(() => {});
  const call = async (method, path, body) => {
    const resolved = router.resolve(method, path.split('?')[0]);
    if (!resolved || resolved === 'method_mismatch') return { noRoute: true };
    try {
      return await resolved.handler({}, { params: resolved.params ?? {}, query: new URLSearchParams(path.split('?')[1] ?? '') }, body, undefined);
    } catch (err) {
      return { thrown: true, code: err?.code, status: err?.status, message: err?.message };
    }
  };
  return { keychain, call, store: mcp.store };
};

const rowOf = (store, id) => store.get(id, 'custom');
const configOf = (store, id) => JSON.parse(rowOf(store, id)?.configJson ?? '{}');

/** 同毫秒冻结（票面复现同款：Date.now 恒等 FROZEN_MS）；返回解冻句柄。 */
const freezeClock = () => {
  const real = Date.now;
  Date.now = () => FROZEN_MS;
  return () => { Date.now = real; };
};

// ---------------------------------------------------------------------------
// 2) P 段：票面锚——同毫秒 POST，header/env 值不再互覆
// ---------------------------------------------------------------------------
console.log('== 2) P: same-millisecond POST header+env (ticket anchor) ==');
const p = mountCenter('p69-p.db');
{
  const unfreeze = freezeClock();
  const post = await p.call('POST', '/v1/juscite.mcp.center/custom', {
    name: 'P69-A', endpoint: 'http://127.0.0.1:9/mcp', transport: 'remote',
    headers: [{ key: 'X-Test', value: HEADER_CANARY, secret: false }],
    env: [{ key: 'DEMO_VAR', value: ENV_CANARY, secret: false }],
  });
  unfreeze();
  check('P1/post-ok', '冻结同毫秒 POST /custom 成功（票面同条件同请求形状）', typeof post?.id === 'string' && !post.thrown, JSON.stringify(post).slice(0, 160));
  const cfg = configOf(p.store, post.id);
  const hid = cfg.headers?.[0]?.id;
  const eid = cfg.env?.[0]?.id;
  check('P2/no-collision', '票面锚：header[0]/env[0] id 不再同毫秒碰撞（原缺陷=两 id 均 fmwpn5s000）',
    typeof hid === 'string' && typeof eid === 'string' && hid !== eid,
    `headerId=${hid} envId=${eid}`);
  check('P3/values-both', 'values 两值并存零覆盖：header=HEADER_CANARY、env=ENV_CANARY（原缺陷=只剩 ENV_CANARY）',
    cfg.values?.[hid] === HEADER_CANARY && cfg.values?.[eid] === ENV_CANARY,
    JSON.stringify(cfg.values));
  const view = await p.call('GET', '/v1/juscite.mcp.center/custom', undefined);
  const row = (view ?? []).find((r) => r.id === post.id);
  check('P4/get-readback', 'GET 读回各归各位：header.value=HEADER_CANARY（原缺陷=读回 ENV_CANARY）',
    row?.headers?.[0]?.value === HEADER_CANARY && row?.env?.[0]?.value === ENV_CANARY,
    JSON.stringify({ header: row?.headers?.[0], env: row?.env?.[0] }).slice(0, 200));
}

// ---------------------------------------------------------------------------
// 3) S 段：同毫秒 secret 双桶——secretValues/keychain 不再同键互覆
// ---------------------------------------------------------------------------
console.log('== 3) S: same-millisecond secret header+env ==');
{
  const s = mountCenter('p69-s.db');
  const unfreeze = freezeClock();
  const post = await s.call('POST', '/v1/juscite.mcp.center/custom', {
    name: 'P69-B', endpoint: 'http://127.0.0.1:9/mcp', transport: 'remote',
    headers: [{ key: 'X-Sec', value: SEC_H, secret: true }],
    env: [{ key: 'E-Sec', value: SEC_E, secret: true }],
  });
  unfreeze();
  const cfg = configOf(s.store, post.id);
  const hid = cfg.headers?.[0]?.id;
  const eid = cfg.env?.[0]?.id;
  check('S1/secret-no-collision', '同毫秒 secret 双桶 id 不碰撞', typeof hid === 'string' && hid !== eid, `headerId=${hid} envId=${eid}`);
  check('S2/keychain-both', 'keychain 两值并存（原缺陷=secretValues 同 id 互覆只剩一值）：get(customSecretKey) 各归各位',
    s.keychain.size() === 2
    && (await s.keychain.get(`mcp.custom.${post.id}.${hid}`)) === SEC_H
    && (await s.keychain.get(`mcp.custom.${post.id}.${eid}`)) === SEC_E,
    `keys=${JSON.stringify(s.keychain.keys())}`);
  check('S3/values-clean', 'config_json.values 不含 secret 明文（#135 原口径不回退）',
    Object.keys(cfg.values ?? {}).length === 0, JSON.stringify(cfg.values));
  const view = await s.call('GET', '/v1/juscite.mcp.center/custom', undefined);
  const row = (view ?? []).find((r) => r.id === post.id);
  check('S4/masked-both', '视图双 secret 均 configured+掩码（秘密面只投影 configured/masked；原缺陷=一桶互覆后失值）',
    row?.headers?.[0]?.secret === true && row?.headers?.[0]?.configured === true && typeof row?.headers?.[0]?.masked === 'string'
    && row?.env?.[0]?.secret === true && row?.env?.[0]?.configured === true && typeof row?.env?.[0]?.masked === 'string',
    JSON.stringify({ header: row?.headers?.[0], env: row?.env?.[0] }).slice(0, 240));
}

// ---------------------------------------------------------------------------
// 4) M 段：同毫秒 PATCH（跨调用同毫秒撞旧 id 不可达；values 按最终集重建）
// ---------------------------------------------------------------------------
console.log('== 4) M: same-millisecond PATCH on the P-row ==');
{
  const row = (await p.call('GET', '/v1/juscite.mcp.center/custom', undefined)).find((r) => r.name === 'P69-A');
  const before = configOf(p.store, row.id);
  const oldHid = before.headers[0].id;
  const oldEid = before.env[0].id;
  const unfreeze = freezeClock();
  const patch = await p.call('PATCH', `/v1/juscite.mcp.center/custom/${row.id}`, {
    headers: [{ key: 'X-Test', value: 'HEADER_2_69', secret: false }],
    env: [{ key: 'DEMO_VAR', value: 'ENV_2_69', secret: false }],
  });
  unfreeze();
  const after = configOf(p.store, row.id);
  const nhid = after.headers[0].id;
  const neid = after.env[0].id;
  check('M1/patch-ok', '冻结同毫秒 PATCH 成功（与建行同一毫秒值=跨调用同毫秒边界）', patch?.ok === true, JSON.stringify(patch));
  check('M2/no-stale-collision', '新 id 避开既占 id 集：两新 id ≠ 旧行任一 id 且互不相同',
    nhid !== oldHid && nhid !== oldEid && neid !== oldHid && neid !== oldEid && nhid !== neid,
    `old=${oldHid}/${oldEid} new=${nhid}/${neid}`);
  check('M3/values-rebuilt', 'values 按最终非密 spec 集重建（#51 口径不回退）：只含新 id 新值，旧值零滞留',
    after.values?.[nhid] === 'HEADER_2_69' && after.values?.[neid] === 'ENV_2_69'
    && Object.keys(after.values ?? {}).sort().join(',') === [nhid, neid].sort().join(','),
    JSON.stringify(after.values));
}

// ---------------------------------------------------------------------------
// 5) U 段：secret 无值复用既有 id——keychain 锚不变且不被新 id 撞
// ---------------------------------------------------------------------------
console.log('== 5) U: secret reuse id stays unique ==');
{
  const s = mountCenter('p69-u.db');
  const post = await s.call('POST', '/v1/juscite.mcp.center/custom', {
    name: 'P69-C', endpoint: 'http://127.0.0.1:9/mcp', transport: 'remote',
    headers: [{ key: 'X-Keep', value: SEC_H, secret: true }],
  });
  const before = configOf(s.store, post.id);
  const keepId = before.headers[0].id;
  const unfreeze = freezeClock();
  const patch = await s.call('PATCH', `/v1/juscite.mcp.center/custom/${post.id}`, {
    headers: [{ key: 'X-Keep', secret: true }], // 无值 → 复用既有 id（票面「更新中复用既有 secret id」）
    env: [{ key: 'NEW_E_69', value: 'EV_69', secret: false }],
  });
  unfreeze();
  const after = configOf(s.store, post.id);
  const newEid = after.env[0].id;
  check('U1/reuse-id-kept', '复用既有 secret id 原样沿用（keychain 锚不变）', after.headers[0].id === keepId, `keepId=${keepId}`);
  check('U2/reuse-unique', '复用 id 不被同毫秒新 id 撞：env 新 id ≠ 复用 id', newEid !== keepId, `newEid=${newEid}`);
  check('U3/keychain-reachable', '复用后 keychain 值仍可达（get=原值）',
    (await s.keychain.get(`mcp.custom.${post.id}.${keepId}`)) === SEC_H,
    `keys=${JSON.stringify(s.keychain.keys())}`);
  const view = await s.call('GET', '/v1/juscite.mcp.center/custom', undefined);
  const row = (view ?? []).find((r) => r.id === post.id);
  check('U4/reuse-configured', '复用识别原样：视图 secret configured=true（无值提交不 400）',
    row?.headers?.[0]?.configured === true && row?.headers?.[0]?.masked !== null, JSON.stringify(row?.headers?.[0]));
}

// ---------------------------------------------------------------------------
// 6) B 段：双桶压满 16+16 —— 同毫秒 32 id 全不重号（统一唯一 id 源直证）
// ---------------------------------------------------------------------------
console.log('== 6) B: 16+16 buckets, 32 unique ids in one millisecond ==');
{
  const b = mountCenter('p69-b.db');
  const unfreeze = freezeClock();
  const post = await b.call('POST', '/v1/juscite.mcp.center/custom', {
    name: 'P69-D', endpoint: 'http://127.0.0.1:9/mcp', transport: 'remote',
    headers: Array.from({ length: 16 }, (_, i) => ({ key: `X-${i}`, value: `HV-${i}`, secret: false })),
    env: Array.from({ length: 16 }, (_, i) => ({ key: `E-${i}`, value: `EV-${i}`, secret: false })),
  });
  unfreeze();
  const cfg = configOf(b.store, post.id);
  const ids = [...(cfg.headers ?? []).map((s) => s.id), ...(cfg.env ?? []).map((s) => s.id)];
  check('B1/32-unique-ids', '同毫秒 16 头 + 16 环境变量 = 32 个 id 全不重号（跨桶统一序源）',
    ids.length === 32 && new Set(ids).size === 32,
    `distinct=${new Set(ids).size}/32 sample=${ids.slice(0, 4).join(',')}`);
  check('B2/32-values-intact', '32 个值逐 id 各归各位零互覆',
    (cfg.headers ?? []).every((s) => cfg.values?.[s.id] === `HV-${s.key.slice(2)}`)
    && (cfg.env ?? []).every((s) => cfg.values?.[s.id] === `EV-${s.key.slice(2)}`),
    `valuesCount=${Object.keys(cfg.values ?? {}).length}`);
}

// ---------------------------------------------------------------------------
// 7) R 段：回归——不冻时钟正常路径 + probe-51 关键锚（未触碰桶保留）
// ---------------------------------------------------------------------------
console.log('== 7) R: regression (unfrozen clock + untouched-bucket retention) ==');
{
  const r = mountCenter('p69-r.db');
  const post = await r.call('POST', '/v1/juscite.mcp.center/custom', {
    name: 'P69-E', endpoint: 'http://127.0.0.1:9/mcp', transport: 'remote',
    headers: [{ key: 'X-Real', value: 'HV-REAL-69', secret: false }],
  });
  const cfg1 = configOf(r.store, post.id);
  check('R1/normal-post', '不冻时钟正常 POST：id 形状存活、值落位', cfg1.values?.[cfg1.headers[0].id] === 'HV-REAL-69', JSON.stringify(cfg1.values));
  await new Promise((resolve) => setTimeout(resolve, 10)); // 错峰（probe-51 同款姿态）
  const patch = await r.call('PATCH', `/v1/juscite.mcp.center/custom/${post.id}`, {
    env: [{ key: 'E-Add', value: 'EV-ADD-69', secret: false }], // 只动 env 桶
  });
  const cfg2 = configOf(r.store, post.id);
  check('R2/untouched-bucket', '未触碰桶保留（#51 锚）：只 PATCH env 时 headers specs/values 原样',
    patch?.ok === true
    && JSON.stringify(cfg2.headers) === JSON.stringify(cfg1.headers)
    && cfg2.values?.[cfg1.headers[0].id] === 'HV-REAL-69'
    && Object.keys(cfg2.values ?? {}).length === 2,
    JSON.stringify(cfg2.values));
  const ids = [...cfg2.headers.map((s) => s.id), ...cfg2.env.map((s) => s.id)];
  check('R3/cross-call-no-collision', '跨调用（POST+PATCH 错峰）id 全局不重号', new Set(ids).size === ids.length, `distinct=${new Set(ids).size}/${ids.length}`);
}

// ---------------------------------------------------------------------------
// 8) W 段：源码钉（原缺陷 id 模板零残留 + 修法在位）
// ---------------------------------------------------------------------------
console.log('== 8) W: source pins ==');
{
  const src = read(join(REPO_ROOT, 'runtime', 'src', 'modules', 'mcp-center.ts'));
  check('W1/kv-id-source-pin', 'mcp-center.ts 含 KvIdSource 统一序源类型与递增取号', src.includes('type KvIdSource') && src.includes('shared.seq'), 'runtime/src/modules/mcp-center.ts');
  check('W2/old-template-zero-residue', '原缺陷 id 模板（f${bucket}${i}）零残留', !src.includes('`f${bucket}${i}`'), 'mcp-center.ts normalizeKv');
  check('W3/taken-set-pin', 'PATCH 既占 id 集=cur 两桶全部 spec id（跨调用同毫秒撞旧 id 不可达）',
    src.includes('[...cur.headers, ...cur.env].map((s) => s.id)'), 'mcp-center.ts PATCH /custom/:id');
  check('W4/signature-pin', 'normalizeKv 签名显式收 shared 序源参数', src.includes('shared: KvIdSource'), 'mcp-center.ts normalizeKv');
}

process.exit(finish('probe-69-mcp-kv-id-uniqueness'));
