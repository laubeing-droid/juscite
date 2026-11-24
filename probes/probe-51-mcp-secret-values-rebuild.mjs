#!/usr/bin/env node
/**
 * probe-51-mcp-secret-values-rebuild — PIT #51（RV-04）票面验收：MCP 字段
 * plain→secret 后，旧明文不再滞留当前 config_json.values；删除/改名产生的
 * 失活 spec id 明文同样清理；既有行启动即安全迁移（幂等零改写）。
 *
 * 票面判定（复现锚）：
 *   ①原 PATCH /custom/:id values={...cur.values} 全量继承+只追加新
 *     plainValues，从不按最终非密 spec 集删除旧字段——Authorization 由普通值
 *     改为 secret 后 keychain 已存新值、视图掩码，但现行 configJson 仍含旧
 *     明文（plaintextStillInCurrentConfig=true）；
 *   ②处置要求：根据最终 headers/env 的非密 spec 集重建 values；对
 *     plain→secret、删除、改名均清理失活值；先安全迁移现行行；历史备份/WAL
 *     取证残留另账（不谎称逻辑删除=物理擦除）。
 *
 * 修法（runtime/src/modules/mcp-center.ts）：PATCH /custom/:id values 按
 * 最终非密 spec 集重建（失活 id 旧明文一律不继承；本轮新 plainValues 原样
 * 落位；未触碰桶保留现行非密值）+ apply() 启动清扫迁移现行行（只摘 values
 * 失活键，specs 与其余字段不动；幂等=无失活 id 行零改写；非 JSON 行原样保留
 * 走读取面自有错误路径；失败上抛 fail loud）。
 *
 * 被测面：HEAD 源码临时 tsc 构建 → 真编译产物 mountMcpCenterModule 进程内
 * 挂载（Router 直驱 + host.keychain 内存 stub 同 probe-c3-mcp-center 姿态）。
 * 合成材料（PROBE-* 假值），零凭据零网络。
 *
 * 运行：node probes/probe-51-mcp-secret-values-rebuild.mjs（全绿 exit 0；破线 exit 1）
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
const RT_BUILD = join(RUNTIME, `.probe-dist-51-${process.pid}`);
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
  process.exit(finish('probe-51-mcp-secret-values-rebuild'));
}
process.on('exit', () => { try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ } });

const { Router } = await import(pathToFileURL(join(RT_BUILD, 'server', 'router.js')).href);
const { MCP_CENTER_MODULE_NAME, mountMcpCenterModule } = await import(pathToFileURL(join(RT_BUILD, 'modules', 'mcp-center.js')).href);
check('boot/import', '真编译产物 router.js + mcp-center.js 导入成功', typeof Router === 'function' && typeof mountMcpCenterModule === 'function');

const createRequire = (await import('node:module')).createRequire;
const Database = createRequire(join(RUNTIME, 'package.json'))('better-sqlite3');

const SYNTH = mkdtempSync(join(tmpdir(), 'juscite-probe-51-'));
process.on('exit', () => { try { rmSync(SYNTH, { recursive: true, force: true }); } catch { /* best effort */ } });
mkdirSync(join(SYNTH, 'modules'), { recursive: true });

const PLAIN_OLD = 'PROBE-PLAIN-OLD-VALUE-51';
const SECRET_NEW = 'PROBE-HEADER-SECRET-NEW-51';
const STALE_PLAIN = 'PROBE-STALE-PLAINTEXT-51';

const makeKeychain = () => {
  const m = new Map();
  const ops = { set: 0, delete: 0 };
  return {
    ops,
    get: async (name) => (m.has(name) ? m.get(name) : null),
    set: async (name, value) => { m.set(name, value); ops.set += 1; },
    delete: async (name) => { m.delete(name); ops.delete += 1; },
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

// ---------------------------------------------------------------------------
// 2) P 段：plain→secret（票面锚）——旧明文退出当前 config_json
// ---------------------------------------------------------------------------
console.log('== 2) P: plain->secret removes old plaintext from live config ==');
{
  const { keychain, call, store } = mountCenter('p.db');
  const added = await call('POST', '/v1/juscite.mcp.center/custom', {
    name: '合成自接-51', transport: 'remote', endpoint: 'https://synthetic.example/mcp',
    headers: [{ key: 'Authorization', value: PLAIN_OLD, secret: false }],
  });
  const id = added?.id;
  check('P1-add-plain', 'POST /custom 普通值落 values（现行行为原样）',
    typeof id === 'string' && configOf(store, id)?.values && Object.values(configOf(store, id).values).includes(PLAIN_OLD), JSON.stringify(configOf(store, id)?.values));

  const patched = await call('PATCH', `/v1/juscite.mcp.center/custom/${id}`, {
    headers: [{ key: 'Authorization', value: SECRET_NEW, secret: true }],
  });
  check('P2-patch-ok', 'PATCH plain→secret 返回 ok', patched?.ok === true, JSON.stringify(patched));

  const cfg = configOf(store, id);
  const rawJson = rowOf(store, id)?.configJson ?? '';
  check('P3-no-plaintext-in-config', '票面锚：旧明文零滞留当前 config_json（原缺陷 plaintextStillInCurrentConfig=true）',
    !rawJson.includes(PLAIN_OLD), rawJson.slice(0, 200));
  check('P4-secret-in-keychain', '新 secret 落 keychain（原行为）', keychain.size() === 1 && [...keychain.keys()][0].includes(id), JSON.stringify(keychain.keys()));
  check('P5-specs-secret', 'headers spec = secret:true（无值）', cfg.headers?.length === 1 && cfg.headers[0].secret === true && cfg.values && Object.keys(cfg.values).length === 0, JSON.stringify(cfg));

  const view = (await call('GET', '/v1/juscite.mcp.center/custom'))?.[0];
  check('P6-view-masked', 'GET 视图 configured+掩码面（值零出面，原契约）', Boolean(view) && !JSON.stringify(view).includes(SECRET_NEW), JSON.stringify(view).slice(0, 200));

  // 删除 secret spec（headers:[]）→ keychain 同步清（原行为）+ values 仍无明文
  await call('PATCH', `/v1/juscite.mcp.center/custom/${id}`, { headers: [] });
  check('P7-delete-clears-keychain', '删除 secret spec → keychain 同步清（原行为；keychain 空）', keychain.size() === 0, `size=${keychain.size()}`);
  check('P8-delete-no-plaintext', '删除后 config_json 仍零明文（specs=[] values={}）',
    !rowOf(store, id).configJson.includes(PLAIN_OLD) && !rowOf(store, id).configJson.includes(SECRET_NEW), rowOf(store, id).configJson.slice(0, 160));
}

// ---------------------------------------------------------------------------
// 3) R 段：删除/改名失活清理 + 未触碰桶保留
//（夹具注记：字段 spec id 生成 `f${Date.now().toString(36)}${i}` 跨桶/跨调用
//  同毫秒碰撞（headers 与 env 同 id → plainValues 互相覆盖）——既有行为，与
//  总账 MCP 组 #69「同毫秒字段 ID 覆盖」同族（center 配置面观察，非本票范围
//  不跨票施工，具名记账）；夹具错峰：每次写操作间隔 ≥5ms 使 bucket 不同）
// ---------------------------------------------------------------------------
const settle = () => new Promise((r) => setTimeout(r, 5));
console.log('== 3) R: stale ids from delete/rename cleaned, untouched bucket kept ==');
{
  const { call, store } = mountCenter('r.db');
  const added = await call('POST', '/v1/juscite.mcp.center/custom', {
    name: '合成自接-R51', transport: 'remote', endpoint: 'https://synthetic.example/mcp',
    headers: [{ key: 'Region', value: 'PROBE-REGION-OLD-51', secret: false }],
  });
  const id = added?.id;
  check('R1-post-plain', 'POST 后 headers 桶 values 落一值（现行行为原样）',
    Object.values(configOf(store, id).values).includes('PROBE-REGION-OLD-51'), JSON.stringify(configOf(store, id).values));
  await settle();

  // PATCH 补 env 桶（headers 未触碰=旧 id 保留）
  await call('PATCH', `/v1/juscite.mcp.center/custom/${id}`, {
    env: [{ key: 'BASE_URL', value: 'PROBE-ENV-URL-51', secret: false }],
  });
  await settle();
  const cfgTwo = configOf(store, id);
  const envSpecIds = cfgTwo.env.map((s) => s.id);
  check('R2-two-buckets', 'PATCH 补 env 后两桶 values 并存（headers 旧 id 保留+env 新 id 落位）',
    Object.keys(cfgTwo.values).length === 2 && envSpecIds.every((fid) => cfgTwo.values[fid] === 'PROBE-ENV-URL-51'), JSON.stringify(cfgTwo.values));

  // 改名（headers 重提交=新 spec id；env 未触碰）
  await call('PATCH', `/v1/juscite.mcp.center/custom/${id}`, {
    headers: [{ key: 'Region2', value: 'PROBE-REGION-NEW-51', secret: false }],
  });
  await settle();
  const cfgAfterRename = configOf(store, id);
  const rawAfterRename = rowOf(store, id).configJson;
  check('R3-rename-cleans-old-id', '改名（新 id）→ 旧 header id 明文不滞留（失活清理）', !rawAfterRename.includes('PROBE-REGION-OLD-51'), rawAfterRename.slice(0, 220));
  check('R4-untouched-env-kept', '未触碰 env 桶 values 原样保留（只摘失活键，不动活值）',
    envSpecIds.every((fid) => cfgAfterRename.values[fid] === 'PROBE-ENV-URL-51'), JSON.stringify(cfgAfterRename.values));

  // 删除整个 headers 桶 → 其明文退出
  await call('PATCH', `/v1/juscite.mcp.center/custom/${id}`, { headers: [] });
  const cfgAfterDelete = configOf(store, id);
  check('R5-delete-cleans', '删除 headers 桶 → 其明文退出 values；env 桶仍保留', !rowOf(store, id).configJson.includes('PROBE-REGION-NEW-51') && Object.keys(cfgAfterDelete.values).length === envSpecIds.length, JSON.stringify(cfgAfterDelete.values));
}

// ---------------------------------------------------------------------------
// 4) M 段：既有行启动安全迁移（票前形态行）+ 幂等
// ---------------------------------------------------------------------------
console.log('== 4) M: startup migration of existing rows ==');
{
  // 造「票前形态」：现行实现先建行，再经 DB 直改注入失活 values 键（模拟旧
  // 无限继承 Map 遗留；specs 原样=迁移只准摘 values 失活键）
  const first = mountCenter('m.db');
  const added = await first.call('POST', '/v1/juscite.mcp.center/custom', {
    name: '合成自接-M51', transport: 'remote', endpoint: 'https://synthetic.example/mcp',
    headers: [{ key: 'Token', value: 'PROBE-LIVE-PLAIN-51', secret: false }],
  });
  const id = added?.id;
  const liveId = Object.keys(configOf(first.store, id).values)[0];
  const db = new Database(join(SYNTH, 'modules', 'm.db'));
  const raw = JSON.parse(db.prepare('SELECT config_json FROM mcp_registry WHERE id = ?').get(id).config_json);
  raw.values['fDEADBEEF'] = STALE_PLAIN; // 旧世代失活 spec id 的明文
  db.prepare('UPDATE mcp_registry SET config_json = ? WHERE id = ?').run(JSON.stringify(raw), id);
  db.close();
  const beforeBytes = rowOf(first.store, id).configJson;
  check('M1-poisoned-fixture', '票前形态夹具在位：values 携失活 id 明文（specs 原样）', beforeBytes.includes(STALE_PLAIN) && JSON.parse(beforeBytes).headers.length === 1, beforeBytes.slice(0, 200));
  first.store.close?.();

  // 重新挂载（apply 启动清扫）→ 失活键摘除、活值保留、specs 不动
  const second = mountCenter('m.db');
  const afterBytes = rowOf(second.store, id).configJson;
  const afterCfg = JSON.parse(afterBytes);
  check('M2-sweep-removes-stale', '启动迁移：失活 id 明文退出当前 config_json（票面「先安全迁移现行行」）', !afterBytes.includes(STALE_PLAIN), afterBytes.slice(0, 220));
  check('M3-live-value-kept', '活值保留（id 不变值不变）', afterCfg.values[liveId] === 'PROBE-LIVE-PLAIN-51', JSON.stringify(afterCfg.values));
  check('M4-specs-untouched', 'headers specs 原样（迁移只摘 values 失活键）', JSON.stringify(afterCfg.headers) === JSON.stringify(JSON.parse(beforeBytes).headers));

  // 幂等：再挂一次零改写
  const bytesAfterSecond = rowOf(second.store, id).configJson;
  const third = mountCenter('m.db');
  const bytesAfterThird = rowOf(third.store, id).configJson;
  check('M5-idempotent', '再次挂载幂等：无失活 id 行零改写（config_json 字节相同）', bytesAfterSecond === bytesAfterThird, `${bytesAfterSecond.length}B vs ${bytesAfterThird.length}B`);
  second.store.close?.();
  third.store.close?.();
}

// ---------------------------------------------------------------------------
// 5) W 段：静态钉
// ---------------------------------------------------------------------------
console.log('== 5) W static pins ==');
{
  const src = read(join(RUNTIME, 'src', 'modules', 'mcp-center.ts'));
  check('W1-patch-rebuild', 'PATCH values 按最终非密 spec 集重建（不再无限继承旧 Map）',
    src.includes('const livePlainIds = new Set([...headers, ...env].filter((s) => !s.secret).map((s) => s.id))') && src.includes('if (livePlainIds.has(fid)) values[fid] = v;'));
  // `...cur.values` 仅存于 plugin configure 路由（def.fields 静态、key 键控、
  // secret 旗固定=无 plain→secret 面，非本票范围具名保留）；custom PATCH 面
  // 须为零命中
  const inheritCount = (src.match(/\.\.\.cur\.values/g) ?? []).length;
  check('W2-no-blind-inherit', 'custom PATCH 全量继承零残留（plugin 路由一处具名保留=静态字段无失活面）', inheritCount === 1 && src.includes("const values = { ...cur.values };\n          let changed = false;"), `inherit occurrences=${inheritCount}`);
  check('W3-startup-sweep', 'apply() 启动清扫迁移在位（listCustom 逐行摘失活键）', src.includes('for (const r of store.listCustom())') && src.includes('const stale = Object.keys(raw.values ?? {})'));
  check('W4-keychain-chain-kept', 'keychain 清理链原样（keepIds 语义不变）', src.includes('const keepIds = new Set([...headers, ...env].filter((s) => s.secret).map((s) => s.id))'));
}

process.exit(finish('probe-51-mcp-secret-values-rebuild'));
