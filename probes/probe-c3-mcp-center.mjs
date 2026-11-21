#!/usr/bin/env node
/**
 * probe-c3-mcp-center — B5 批5 · B6 三方生态 · M14 MCP 中心 13 项落地门
 * （juscite.mcp.center：#134-138 custom 5 + #139-141 center 3 + #142-146
 * plugins 5；设计依据 = docs/internal/port-plan-modular-20261117.md §5.3 M14 + §9.3 B6
 * 行 + §9.4 ER-C4-k + mcp-center.ts 头注）。
 *
 * 断言：
 *   1. build        HEAD 临时 tsc 构建；
 *   2. mount        core 99 + C2 2 + audit 3 + mcp.center 13 = 117；13 条逐位
 *                   追加在 [104..116]（I-1）；前 98 sha == 基线；模块能力簿记
 *                   = 1（host.keychain 依赖具名在 title）；
 *   3. catalog      GET /center 全量清单语义（ER-C4-k 消解）：firstParty 6 +
 *                   remoteSlots 4 + plugins 4（qcc 10 / pkulaw 9 / yuandian 1 /
 *                   tyc 1 server 矩阵 EXACT）+ customs；插件视图零 urlTemplate/零
 *                   Bearer/零凭据材料出面；
 *   4. failclosed   keychain 缺省不可达：plugin install / custom add /
 *                   import-legacy → 503 具名 capability_unavailable 且 store
 *                   零行（不留明文退路）；health → {ready:false}；readiness →
 *                   issue=keychain_unavailable 具名；
 *   5. plugins      #142 install（required secret 入 keychain；EXACT server
 *                   key 白名单过滤 + 缺省矩阵回填；缺 required → 400 请输入…；
 *                   未知插件 404）→ #144 configure（无变化不落库）→ #145
 *                   toggle → #143 uninstall（行删 + keychain 凭据清除）；
 *   6. custom       #135 add（local=parseCommandLine 引号分词 / remote=http(s)
 *                   守卫 / transport 白名单 / kv ≤16 组 / 键名非空 / secret 无
 *                   值具名 400）→ secret 只落 keychain（config_json 零明文，
 *                   非密 spec 值照存）→ #136 update（secret 无值复用既有 id；
 *                   删除 secret spec 同步清 keychain）→ #138 toggle → #137
 *                   remove（行 + 凭据全清）；未闭合引号 → 400 具名（EXACT
 *                   parseCommandLine 语义，含单元级直测）；
 *   7. legacy       #146：legacyImport 视图标志（仅 pkulaw）→ yuandian 无可
 *                   导入 409 → pkulaw 导入 = keychain 键复制（原值不删）+
 *                   缺省矩阵落行 → 重复导入 409 → 未检测到历史凭据 409；
 *   8. readiness    #141 状态机全链：not_installed（qcc 安装不改变）→
 *                   disabled → missing_key → health_unavailable → connecting →
 *                   needs_auth（401 regex）→ connection_failed → ready
 *                   （已连接）→ case_service_disabled（pkulaw 未选案例服务）；
 *   9. db-scan      模块 DB（db/-wal/-shm 拼接）字节级负向断言：合成密钥值
 *                   零残留；keychain stub 正控在位（证明确实走了密钥链）；
 *   10. audit       九类 kind EXACT（mcp.plugin.install/uninstall/configure/
 *                   toggle/import-legacy + mcp.custom.add/update/remove/toggle）
 *                   且 payload 零密钥材料；
 *   11. spawn       HEAD serve-entry HTTP 全链：center 200 全量清单 +
 *                   readiness keychain_unavailable + install 503 fail-closed +
 *                   health 200 + custom 200（JUSCITE_* env 聚合，外部仓零接触）。
 *
 * 合成材料：全部密钥/名称为探针合成值，零真实凭据零真实个人信息。杀进程纪律：
 * 本探针只 spawn node 子进程并 cleanupRt 优雅关停，不涉 Win32 进程击杀。
 *
 * 用法：node probes/probe-c3-mcp-center.mjs   （全绿 exit 0；破线 exit 1）
 */
import { spawnSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { waitReady, req, cleanupRt, makeChecks, ensureAbiCompatibleNode } from './rig.mjs';

ensureAbiCompatibleNode();

const { check, finish } = makeChecks();

const BASELINE_SHA256 = '72c5aea035661b0c51c9b0c90c73197318747851025f52aa360222be282f4182';
const BASELINE_LINES = [
  'GET /v1/runtime/info', 'GET /v1/threads', 'POST /v1/threads', 'GET /v1/threads/:id', 'PATCH /v1/threads/:id',
  'DELETE /v1/threads/:id', 'POST /v1/threads/:id/turns', 'GET /v1/threads/:id/turns/:turnId',
  'POST /v1/threads/:id/turns/:turnId/interrupt', 'POST /v1/threads/:id/turns/:turnId/steer', 'GET /v1/usage',
  'POST /v1/threads/:id/fork', 'GET /v1/threads/:id/goal', 'POST /v1/threads/:id/goal',
  'DELETE /v1/threads/:id/goal', 'GET /v1/threads/:id/todos', 'POST /v1/threads/:id/todos',
  'DELETE /v1/threads/:id/todos', 'POST /v1/threads/:id/compact', 'POST /v1/sessions/:id/resume-thread',
  'GET /v1/runtime/gui-tool-context', 'POST /v1/runtime/office-fallback/mark', 'POST /v1/runtime/office-fallback/consume',
  'GET /v1/runtime/office-fallback/status', 'POST /v1/runtime/approvals/ask', 'POST /v1/runtime/tool-updates',
  'POST /v1/approvals/:id', 'POST /v1/user-inputs/:id', 'POST /v1/user-input/:id', 'POST /v1/runtime/user-inputs/ask',
  'GET /v1/attachments', 'POST /v1/attachments', 'POST /v1/attachments/from-file', 'GET /v1/attachments/diagnostics',
  'GET /v1/attachments/:id', 'GET /v1/attachments/:id/content', 'GET /v1/memory', 'POST /v1/memory',
  'GET /v1/memory/diagnostics', 'PATCH /v1/memory/:id', 'DELETE /v1/memory/:id', 'POST /v1/knowledge/sync',
  'GET /v1/knowledge/search', 'GET /v1/knowledge/agent-sources', 'GET /v1/knowledge/retrieve',
  'GET /v1/knowledge/diagnostics', 'GET /v1/knowledge/tree', 'POST /v1/knowledge/folder',
  'GET /v1/knowledge/file/extract-text', 'GET /v1/knowledge/file/absolute-path', 'POST /v1/knowledge/file',
  'GET /v1/knowledge/file', 'DELETE /v1/knowledge/file', 'POST /v1/knowledge/move', 'POST /v1/knowledge/classify',
  'GET /v1/knowledge/:action', 'POST /v1/knowledge/:action', 'DELETE /v1/knowledge/:action',
  'GET /v1/knowledge/:action/:sub', 'POST /v1/knowledge/:action/:sub', 'DELETE /v1/knowledge/:action/:sub',
  'GET /v1/skills', 'POST /v1/skills/refresh', 'POST /v1/skills/install', 'GET /v1/skills/:id',
  'GET /v1/learning-iteration/status', 'GET /v1/learning-iteration/list', 'POST /v1/learning-iteration/queue',
  'POST /v1/learning-iteration/cancel', 'GET /v1/learning-iteration/:id', 'POST /v1/learning-iteration/:id/rollback',
  'GET /v1/runtime/tools', 'GET /v1/runtime/models', 'GET /v1/runtime/mcp/catalog', 'POST /v1/runtime/mcp/call',
  'POST /v1/runtime/mcp/refresh', 'GET /v1/runtime/tool-catalog', 'POST /v1/runtime/tool-catalog/changed',
  'POST /v1/runtime/delegation/child-run', 'GET /v1/runtime/delegation/diagnostics', 'GET /v1/runtime/auth/status',
  'POST /v1/runtime/auth/login', 'POST /v1/runtime/auth/cancel', 'POST /v1/runtime/auth/logout',
  'POST /v1/model/generate', 'GET /v1/threads/:id/review', 'POST /v1/threads/:id/review',
  'DELETE /v1/threads/:id/review', 'GET /data-compliance/environment', 'POST /data-compliance/tasks',
  'GET /data-compliance/tasks', 'GET /data-compliance/tasks/:id', 'DELETE /data-compliance/tasks/:id',
  'GET /data-compliance/tasks/:id/progress', 'GET /data-compliance/tasks/:id/files/:fileKey',
  'GET /data-compliance/tasks/:id/input', 'GET /v1/runtime/data-compliance/tasks/:id', 'POST /v1/runtime/compress-context',
];
if (BASELINE_LINES.length !== 98) { console.error('FATAL: baseline must be 98'); process.exit(1); }
const shaOf = (ls) => createHash('sha256').update(ls.join('\n'), 'utf8').digest('hex');

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const RT = join(REPO_ROOT, 'runtime');
const TSC = join(RT, 'node_modules', 'typescript', 'bin', 'tsc');

const CP = '/v1/juscite.mcp.center';
/** B5 批5 M14 13 条（模块段尾依链序；[104..116] 逐位钉住） */
const MCP_CENTER_ROUTES = [
  `GET ${CP}/center`,
  `GET ${CP}/health`,
  `GET ${CP}/readiness`,
  `POST ${CP}/plugins`,
  `POST ${CP}/plugins/import-legacy`,
  `POST ${CP}/plugins/:id/uninstall`,
  `POST ${CP}/plugins/:id/configure`,
  `POST ${CP}/plugins/:id/toggle`,
  `GET ${CP}/custom`,
  `POST ${CP}/custom`,
  `PATCH ${CP}/custom/:id`,
  `DELETE ${CP}/custom/:id`,
  `POST ${CP}/custom/:id/toggle`,
];

console.log('== 0) fresh tsc build of HEAD source ==');
const BUILD = join(RT, `.probe-build-b5m14-${process.pid}`);
const builtOk = (() => {
  if (!existsSync(TSC)) return false;
  const r = spawnSync(process.execPath, [TSC, '-p', join(RT, 'tsconfig.json'), '--outDir', BUILD], {
    cwd: RT, encoding: 'utf8', timeout: 300000,
  });
  if (r.status !== 0) { console.error(r.stderr?.slice(0, 1500)); return false; }
  return true;
})();
if (!check('build/fresh', 'HEAD 源码临时 tsc 构建成功（exit 0）', builtOk, TSC)) {
  try { rmSync(BUILD, { recursive: true, force: true }); } catch {}
  process.exit(finish('probe-c3-mcp-center'));
}
const imp = (rel) => import(pathToFileURL(join(BUILD, rel)).href);
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch {} });

const { Router } = await imp('server/router.js');
const { mountHostCapabilitiesModule } = await imp('modules/host-capabilities.js');
const { AUDIT_MODULE_NAME, mountAuditLedgerModule } = await imp('modules/audit-ledger.js');
const { MCP_CENTER_MODULE_NAME, mountMcpCenterModule, parseCommandLine } = await imp('modules/mcp-center.js');

const dataDir = mkdtempSync(join(tmpdir(), 'juscite-b5m14-'));
process.on('exit', () => { try { rmSync(dataDir, { recursive: true, force: true }); } catch {} });

// 合成凭据（探针专用假值；零真实材料）
const QCC_KEY = 'PROBE-QCC-KEY-7f3k9z synthetic';
const YD_KEY = 'PROBE-YUANDIAN-KEY-synthetic-0001';
const TYC_KEY = 'PROBE-TYC-KEY-synthetic-0003';
const PK_TOKEN = 'PROBE-PKULAW-TOKEN-synthetic-0002';
const LEGACY_TOKEN = 'PROBE-LEGACY-PKULAW-TOKEN-old';
const CUSTOM_SECRET = 'PROBE-HEADER-SECRET-synthetic-42';

/** host.keychain 内存 stub（宿主装配 setKeychain 同型；get/set/delete 三操作
 * 最小面）。 */
const makeKeychain = () => {
  const m = new Map();
  return {
    map: m,
    get: async (name) => (m.has(name) ? m.get(name) : null),
    set: async (name, value) => { m.set(name, value); },
    delete: async (name) => { m.delete(name); },
  };
};
const keychain = makeKeychain();

const router = new Router();
for (const line of BASELINE_LINES) {
  const sp = line.indexOf(' ');
  router.add(line.slice(0, sp), line.slice(sp + 1), () => ({}));
}
mountHostCapabilitiesModule(router, {
  store: { getThread: () => undefined, getTurn: () => undefined, listItemsOfTurn: () => [] },
  bus: { emit: () => ({ seq: 0 }) },
});
const auditMounted = mountAuditLedgerModule(router, { dbPath: join(dataDir, 'modules', `${AUDIT_MODULE_NAME}.db`) });
const auditLog = [];
const mcpCenter = mountMcpCenterModule(router, { dbPath: join(dataDir, 'modules', `${MCP_CENTER_MODULE_NAME}.db`) });
mcpCenter.setAuditAppend((input) => {
  auditLog.push(input);
  return auditMounted.store.append(input);
});

const call = async (method, path, body) => {
  const resolved = router.resolve(method, path.split('?')[0]);
  if (!resolved || resolved === 'method_mismatch') return { noRoute: true };
  try {
    return await resolved.handler({}, { params: resolved.params ?? {}, query: new URLSearchParams(path.split('?')[1] ?? '') }, body, undefined);
  } catch (err) {
    return { thrown: true, code: err?.code, status: err?.status, message: err?.message };
  }
};

// ---------------------------------------------------------------------------
// 2) mount：117 表形 + 13 条逐位 + 前 98 sha + 能力簿记（I-1）
// ---------------------------------------------------------------------------
console.log('== 2) mount: append-only + I-1 snapshot ==');
{
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  check('mount/count', '路由表 == 117（core 98 + C2 2 + audit 4【含批5-02 export】+ mcp.center 13）', lines.length === 117, `len=${lines.length}`);
  check('mount/first99-sha', '前 98 条 sha == 基线（I-1 逐位不变）', shaOf(lines.slice(0, 98)) === BASELINE_SHA256, `actual=${shaOf(lines.slice(0, 98))}`);
  // 批6-04（issue #18）：core 99→98 重锚；116→117 修正=批5-02 audit export 1 条
  // 模块段内追加（本探针未随批5-02 同步的存量漂移，同批对齐）
  check('mount/audit-pos', 'audit 4 条逐位在 [100..103]（含批5-02 export）', lines[100] === 'POST /v1/juscite.audit.ledger/entries' && lines[101] === 'GET /v1/juscite.audit.ledger/entries' && lines[102] === 'GET /v1/juscite.audit.ledger/verify' && lines[103] === 'GET /v1/juscite.audit.ledger/export', JSON.stringify(lines.slice(101, 104)));
  check('mount/center-pos', 'M14 13 条逐位追加在 mcp.center 模块段尾 [104..116]（I-1；import-legacy 字面量先于 :id）',
    MCP_CENTER_ROUTES.every((want, i) => lines[104 + i] === want), JSON.stringify(lines.slice(104, 117)));
  const caps = mcpCenter.host.capabilitiesOf?.(MCP_CENTER_MODULE_NAME) ?? [];
  check('caps/registered', '模块能力簿记 = 1（host.keychain 依赖具名在 title）',
    caps.length === 1 && /host\.keychain/.test(String(caps[0]?.title)) && /registry-only/.test(String(caps[0]?.title)), JSON.stringify(caps).slice(0, 260));
}

// ---------------------------------------------------------------------------
// 3) catalog：GET /center 全量清单语义（ER-C4-k 消解；keychain 不可达投影）
// ---------------------------------------------------------------------------
console.log('== 3) catalog: full-list semantics (ER-C4-k) ==');
{
  const r = await call('GET', `${CP}/center`);
  check('catalog/firstparty', 'firstParty 6 条 EXACT id（mcp-legal-data/case/workspace/doc/schedule/compliance）',
    Array.isArray(r.firstParty) && r.firstParty.length === 6
      && JSON.stringify(r.firstParty.map((d) => d.id)) === JSON.stringify(['mcp-legal-data', 'mcp-case', 'mcp-workspace', 'mcp-doc', 'mcp-schedule', 'mcp-compliance']),
    JSON.stringify(r.firstParty?.map((d) => d.id)));
  check('catalog/remoteslots', 'remoteSlots 4 键 EXACT（legal.statute.search/case.search/citation.verify/doc.annotate）',
    r.remoteSlots && JSON.stringify(Object.keys(r.remoteSlots).sort()) === JSON.stringify(['legal.case.search', 'legal.citation.verify', 'legal.doc.annotate', 'legal.statute.search']),
    JSON.stringify(Object.keys(r.remoteSlots ?? {})));
  check('catalog/plugins-matrix', 'plugins 4 定义 + server 矩阵 EXACT（qcc 10 / pkulaw 9 / yuandian 1 / tyc 1）',
    Array.isArray(r.plugins) && r.plugins.length === 4
      && JSON.stringify(r.plugins.map((p) => p.servers.length)) === JSON.stringify([10, 9, 1, 1])
      && r.plugins.map((p) => p.id).join(',') === 'qcc,pkulaw,yuandian,tyc',
    JSON.stringify(r.plugins?.map((p) => [p.id, p.servers.length])));
  check('catalog/qcc-regnames', 'qcc regName EXACT 前段（qcc-company/qcc-risk/qcc-legal-regulation/qcc-legal-case）',
    r.plugins[0]?.servers?.[0]?.regName === 'qcc-company' && r.plugins[0]?.servers?.[1]?.regName === 'qcc-risk'
      && r.plugins[0]?.servers?.[6]?.regName === 'qcc-legal-regulation' && r.plugins[0]?.servers?.[7]?.regName === 'qcc-legal-case',
    JSON.stringify(r.plugins[0]?.servers?.map((s) => s.regName)));
  check('catalog/defaulton', 'defaultOn 矩阵 EXACT（qcc 2 / pkulaw 4 / yuandian 1 / tyc 1）',
    JSON.stringify(r.plugins.map((p) => p.servers.filter((s) => s.defaultOn).length)) === JSON.stringify([2, 4, 1, 1]),
    JSON.stringify(r.plugins.map((p) => p.servers.filter((s) => s.defaultOn).map((s) => s.key))));
  const raw = JSON.stringify(r);
  check('catalog/no-urltemplate', '插件视图零 urlTemplate、零凭据值出面（registry-only 红线；fields.help 的 Bearer/Authorization 字样属原版目录 UI 文本，非凭据材料）',
    !raw.includes('urlTemplate') && !raw.includes('PROBE-') && !raw.includes('••••••••'),
    raw.includes('PROBE-') ? 'SECRET VALUE LEAK' : '');
  check('catalog/keychain-unavailable', 'keychain 缺省投影 = unavailable 具名', r.keychain === 'unavailable', String(r.keychain));
  const health0 = await call('GET', `${CP}/health`);
  check('health/default', '#140 缺省 getHealth → {ready:false, servers:{}}（原版语义 EXACT）',
    health0.ready === false && health0.servers && Object.keys(health0.servers).length === 0, JSON.stringify(health0));
  const readiness0 = await call('GET', `${CP}/readiness`);
  check('readiness/keychain-unavailable', '#141 keychain 不可达 → issue=keychain_unavailable 具名（不谎报缺少凭据）',
    readiness0.ready === false && readiness0.issue === 'keychain_unavailable', JSON.stringify({ issue: readiness0.issue, title: readiness0.title }));
}

// ---------------------------------------------------------------------------
// 4) failclosed：keychain 缺省不可达 → 凭据写面 503 + store 零行
// ---------------------------------------------------------------------------
console.log('== 4) failclosed: keychain unreachable ==');
{
  const inst = await call('POST', `${CP}/plugins`, { pluginId: 'qcc', fields: { apiKey: QCC_KEY } });
  check('failclosed/install-503', 'plugin install → 503 capability_unavailable（不留明文退路）',
    inst.thrown === true && inst.status === 503 && inst.code === 'capability_unavailable', JSON.stringify(inst));
  const add = await call('POST', `${CP}/custom`, { name: '桩', endpoint: 'node server.mjs' });
  check('failclosed/custom-503', 'custom add → 503 capability_unavailable',
    add.thrown === true && add.status === 503 && add.code === 'capability_unavailable', JSON.stringify(add));
  const legacy = await call('POST', `${CP}/plugins/import-legacy`, { pluginId: 'pkulaw' });
  check('failclosed/legacy-503', 'import-legacy → 503 capability_unavailable',
    legacy.thrown === true && legacy.status === 503 && legacy.code === 'capability_unavailable', JSON.stringify(legacy));
  check('failclosed/store-zero-rows', '三次失败后 store 零行（fail-closed 不留半截台账）',
    mcpCenter.store.listCustom().length === 0 && mcpCenter.store.get('plugin:qcc', 'plugin') === undefined && mcpCenter.store.get('plugin:pkulaw', 'plugin') === undefined,
    `customs=${mcpCenter.store.listCustom().length}`);
}

// 达席（两段式注入；以下各段在 keychain available 态）
mcpCenter.setKeychain(keychain);

// ---------------------------------------------------------------------------
// 5) plugins：#142 install → #144 configure → #145 toggle → #143 uninstall
// ---------------------------------------------------------------------------
console.log('== 5) plugins: install/configure/toggle/uninstall ==');
{
  const bad = await call('POST', `${CP}/plugins`, { pluginId: 'qcc', fields: {} });
  check('plugins/missing-required', 'install 缺 required secret → 400 请输入API Key',
    bad.thrown === true && bad.status === 400 && bad.message === '请输入API Key', JSON.stringify(bad));
  const unknown = await call('POST', `${CP}/plugins`, { pluginId: 'nope', fields: { apiKey: 'x' } });
  check('plugins/unknown-404', '未知插件 → 404 未知插件：nope',
    unknown.thrown === true && unknown.status === 404 && unknown.message === '未知插件：nope', JSON.stringify(unknown));
  const inst = await call('POST', `${CP}/plugins`, { pluginId: 'qcc', fields: { apiKey: QCC_KEY }, servers: ['company', 'bogus-key'] });
  check('plugins/install-ok', '#142 install qcc → ok + EXACT 白名单过滤（bogus 剔除后仅剩 company 非空集）',
    inst.ok === true && JSON.stringify(inst.servers) === JSON.stringify(['company']), JSON.stringify(inst));
  check('plugins/install-secret-in-keychain', 'API Key 只落 keychain（EXACT 键名 mcp.plugin.qcc.apiKey）',
    (await keychain.get('mcp.plugin.qcc.apiKey')) === QCC_KEY, 'keychain present');
  const row = mcpCenter.store.get('plugin:qcc', 'plugin');
  const cfg = row ? JSON.parse(row.configJson) : {};
  check('plugins/install-row', '行 kind=plugin enabled=1 + config_json servers/values（零密钥材料）',
    row?.kind === 'plugin' && row.enabled === true && JSON.stringify(cfg.servers) === JSON.stringify(['company']) && JSON.stringify(cfg.values) === '{}' && !row.configJson.includes('PROBE-QCC'),
    JSON.stringify(row?.configJson));
  const center = await call('GET', `${CP}/center`);
  const qccView = center.plugins.find((p) => p.id === 'qcc');
  check('plugins/center-view', 'center 视图 installed=true + secrets.apiKey {configured, masked} 值零出面',
    qccView.installed === true && qccView.enabled === true && qccView.secrets.apiKey.configured === true && qccView.secrets.apiKey.masked === '••••••' && !JSON.stringify(qccView.secrets).includes('PROBE-QCC'),
    JSON.stringify(qccView?.secrets));
  const cfgNoChange = await call('POST', `${CP}/plugins/qcc/configure`, { fields: {}, servers: ['company'] });
  check('plugins/configure-nochange', '#144 无变化 → ok 且不重复落账（audit 不新增 configure）',
    cfgNoChange.ok === true && JSON.stringify(cfgNoChange.servers) === JSON.stringify(['company']) && auditLog.filter((a) => a.kind === 'mcp.plugin.configure').length === 0,
    `configureAudits=${auditLog.filter((a) => a.kind === 'mcp.plugin.configure').length}`);
  const cfg2 = await call('POST', `${CP}/plugins/qcc/configure`, { servers: ['risk', 'ipr'] });
  check('plugins/configure-servers', '#144 servers 选择 → [risk,ipr] + 落账 mcp.plugin.configure',
    cfg2.ok === true && JSON.stringify(cfg2.servers) === JSON.stringify(['risk', 'ipr']) && auditLog.some((a) => a.kind === 'mcp.plugin.configure'),
    JSON.stringify(cfg2));
  const tgl = await call('POST', `${CP}/plugins/qcc/toggle`, { enabled: false });
  check('plugins/toggle-off', '#145 toggle off → enabled=false + 落账 mcp.plugin.toggle',
    tgl.ok === true && tgl.enabled === false && mcpCenter.store.get('plugin:qcc', 'plugin').enabled === false && auditLog.some((a) => a.kind === 'mcp.plugin.toggle'),
    JSON.stringify(tgl));
  const tgl2 = await call('POST', `${CP}/plugins/qcc/toggle`, { enabled: true });
  check('plugins/toggle-on', '#145 toggle on → enabled=true', tgl2.ok === true && tgl2.enabled === true, JSON.stringify(tgl2));
  const notInstalled = await call('POST', `${CP}/plugins/pkulaw/uninstall`, {});
  check('plugins/uninstall-notinstalled', '#143 未安装 → 409 该插件尚未安装',
    notInstalled.thrown === true && notInstalled.status === 409 && notInstalled.message === '该插件尚未安装', JSON.stringify(notInstalled));
  const un = await call('POST', `${CP}/plugins/qcc/uninstall`, {});
  check('plugins/uninstall-ok', '#143 uninstall → 行删 + keychain 凭据清除 + 落账 mcp.plugin.uninstall',
    un.ok === true && mcpCenter.store.get('plugin:qcc', 'plugin') === undefined && (await keychain.get('mcp.plugin.qcc.apiKey')) === null
      && auditLog.some((a) => a.kind === 'mcp.plugin.uninstall'),
    `qccRow=${Boolean(mcpCenter.store.get('plugin:qcc', 'plugin'))}`);

  // 批6-03（issue #17）：tyc 目录条目装卸链（官方端点 EXACT 落行 + keychain 槽）
  const instTyc = await call('POST', `${CP}/plugins`, { pluginId: 'tyc', fields: { apiKey: TYC_KEY } });
  check('plugins/tyc-install', '#142 install tyc → ok + 官方端点 EXACT 落行（endpoint=mcp.tianyancha.com/v1）+ keychain 槽 mcp.plugin.tyc.apiKey',
    instTyc.ok === true && mcpCenter.store.get('plugin:tyc', 'plugin')?.endpoint === 'https://mcp.tianyancha.com/v1'
      && (await keychain.get('mcp.plugin.tyc.apiKey')) === TYC_KEY, JSON.stringify(instTyc));
  const tycView = (await call('GET', `${CP}/center`)).plugins.find((p) => p.id === 'tyc');
  check('plugins/tyc-view', 'tyc 目录视图：name=天眼查 + homepage=open.tianyancha.com + 单 server 缺省全选 + secrets.apiKey configured/masked 值零出面',
    tycView.name === '天眼查' && tycView.homepage === 'https://open.tianyancha.com' && tycView.installed === true
      && JSON.stringify(tycView.selected) === JSON.stringify(['all']) && tycView.secrets.apiKey.configured === true && tycView.secrets.apiKey.masked === '••••••'
      && !JSON.stringify(tycView.secrets).includes('PROBE-TYC'),
    JSON.stringify({ homepage: tycView.homepage, selected: tycView.selected, secrets: tycView.secrets }));
  const unTyc = await call('POST', `${CP}/plugins/tyc/uninstall`, {});
  check('plugins/tyc-uninstall', '#143 tyc uninstall → 行删 + keychain 凭据清除',
    unTyc.ok === true && mcpCenter.store.get('plugin:tyc', 'plugin') === undefined && (await keychain.get('mcp.plugin.tyc.apiKey')) === null, JSON.stringify(unTyc));
}

// ---------------------------------------------------------------------------
// 6) custom：#135 add → #136 update → #138 toggle → #137 remove（+ parseCommandLine）
// ---------------------------------------------------------------------------
console.log('== 6) custom: add/update/toggle/remove ==');
{
  // 单元级 parseCommandLine（EXACT 原版语义）
  let pc1 = null;
  try { pc1 = parseCommandLine('"C:/Program Files/probe stub/server.mjs" --port 9'); } catch (e) { pc1 = `THREW ${e.message}`; }
  check('custom/parse-quoted', 'parseCommandLine 引号分词（空格保留路径 + 参数分段）',
    JSON.stringify(pc1) === JSON.stringify(['C:/Program Files/probe stub/server.mjs', '--port', '9']), JSON.stringify(pc1));
  let pc2 = null;
  try { pc2 = parseCommandLine('"C:/un/closed'); } catch (e) { pc2 = e.message; }
  check('custom/parse-unclosed', 'parseCommandLine 未闭合引号 → 具名「启动命令存在未闭合的引号」',
    pc2 === '启动命令存在未闭合的引号', String(pc2));

  const e1 = await call('POST', `${CP}/custom`, { name: '', endpoint: 'x' });
  check('custom/empty-name', '名称为空 → 400 名称与端点不能为空', e1.thrown === true && e1.status === 400 && e1.message === '名称与端点不能为空', JSON.stringify(e1));
  const e2 = await call('POST', `${CP}/custom`, { name: 'x', endpoint: 'ftp://x', transport: 'remote' });
  check('custom/remote-scheme', 'remote 非 http(s) → 400 远程端点需以 http(s):// 开头', e2.thrown === true && e2.status === 400 && e2.message === '远程端点需以 http(s):// 开头', JSON.stringify(e2));
  const e3 = await call('POST', `${CP}/custom`, { name: 'x', endpoint: 'y', transport: 'ssh' });
  check('custom/transport-guard', 'transport 白名单 → 400 类型仅支持 remote 或 local', e3.thrown === true && e3.status === 400 && e3.message === '类型仅支持 remote 或 local', JSON.stringify(e3));
  const e4 = await call('POST', `${CP}/custom`, { name: 'x', endpoint: '', transport: 'local' });
  check('custom/local-empty', 'local 空端点 → 400 名称与端点不能为空（原版守卫序：名称端点先行；「本地启动命令不能为空」为防御分支）',
    e4.thrown === true && e4.status === 400 && e4.message === '名称与端点不能为空', JSON.stringify(e4));
  const e5 = await call('POST', `${CP}/custom`, { name: 'x', endpoint: 'n s', headers: Array.from({ length: 17 }, (_, i) => ({ key: `k${i}`, value: 'v' })) });
  check('custom/kv-limit', 'headers 17 组 → 400 请求头最多 16 组', e5.thrown === true && e5.status === 400 && e5.message === '请求头最多 16 组', JSON.stringify(e5));
  const e6 = await call('POST', `${CP}/custom`, { name: 'x', endpoint: 'n s', headers: [{ key: '', value: 'v' }] });
  check('custom/kv-emptykey', 'kv 键名空 → 400 请求头第 1 组键名不能为空', e6.thrown === true && e6.status === 400 && e6.message === '请求头第 1 组键名不能为空', JSON.stringify(e6));
  const e7 = await call('POST', `${CP}/custom`, { name: 'x', endpoint: 'n s', headers: [{ key: 'X-K', value: '', secret: true }] });
  check('custom/secret-novalue', '勾选加密未填值 → 400 已勾选加密请填写值（EXACT 文案）',
    e7.thrown === true && e7.status === 400 && e7.message === '请求头“X-K”已勾选加密，请填写值', JSON.stringify(e7));

  const local = await call('POST', `${CP}/custom`, { name: '本地文书桩', endpoint: '"C:/Program Files/probe stub/server.mjs" --port 9' });
  check('custom/add-local', '#135 add local（含引号路径端点）→ id 形状 mcp-custom-* + enabled 1',
    local.id?.startsWith('mcp-custom-') && local.enabled === 1 && local.transport === 'local', JSON.stringify(local));
  const remote = await call('POST', `${CP}/custom`, {
    name: '远端桩（合成）',
    endpoint: 'https://example.invalid/mcp',
    transport: 'remote',
    headers: [
      { key: 'X-Api', value: CUSTOM_SECRET, secret: true },
      { key: 'X-Trace', value: 'plain-trace-1', secret: false },
    ],
    env: [{ key: 'MODE', value: 'probe' }],
  });
  check('custom/add-remote', '#135 add remote → 200 + id 出面', remote.transport === 'remote' && Boolean(remote.id), JSON.stringify(remote));
  const customId = remote.id;
  const listed = await call('GET', `${CP}/custom`);
  const remoteRow = listed.find((c) => c.id === customId);
  check('custom/list-secret-mask', '#134 list：secret spec 只出 configured/masked（值零出面），非密 spec 出 value',
    remoteRow.headers[0].secret === true && remoteRow.headers[0].configured === true && remoteRow.headers[0].masked === '••••••' && remoteRow.headers[0].value === undefined
      && remoteRow.headers[1].secret === false && remoteRow.headers[1].value === 'plain-trace-1'
      && !JSON.stringify(listed).includes(CUSTOM_SECRET),
    JSON.stringify(remoteRow?.headers));
  const envName = `JUSCITE_MCP_CUSTOM_${customId.replace(/[^A-Za-z0-9]/g, '').toUpperCase()}_XAPI`;
  check('custom/env-name-shape', 'customEnvName 形状（JUSCITE_MCP_CUSTOM_* 大写无符号）', /^[A-Z0-9_]+$/.test(envName), envName);

  // update：secret 无值 → 复用既有 spec id（keychain 不变）
  const before = remoteRow.headers[0].id;
  await call('PATCH', `${CP}/custom/${customId}`, { headers: [{ key: 'X-Api', secret: true }] });
  const after1 = (await call('GET', `${CP}/custom`)).find((c) => c.id === customId);
  check('custom/update-reuse', '#136 secret 无值复用既有 id + keychain 值不变',
    after1.headers[0].id === before && after1.headers[0].configured === true && (await keychain.get(`mcp.custom.${customId}.${before}`)) === CUSTOM_SECRET,
    `id=${after1.headers[0].id}`);
  // update：secret spec 移除 → keychain 同步清除
  await call('PATCH', `${CP}/custom/${customId}`, { headers: [{ key: 'X-Trace', value: 'plain-2', secret: false }] });
  const after2 = (await call('GET', `${CP}/custom`)).find((c) => c.id === customId);
  check('custom/update-prune', '#136 删除 secret spec → keychain 同步清除 + 行列只剩非密 spec',
    after2.headers.length === 1 && after2.headers[0].key === 'X-Trace' && (await keychain.get(`mcp.custom.${customId}.${before}`)) === null,
    JSON.stringify(after2.headers));

  const t1 = await call('POST', `${CP}/custom/${local.id}/toggle`, { enabled: false });
  check('custom/toggle-off', '#138 toggle off → enabled=false', t1.ok === true && (await call('GET', `${CP}/custom`)).find((c) => c.id === local.id).enabled === false, JSON.stringify(t1));
  const t2 = await call('POST', `${CP}/custom/${local.id}/toggle`, { enabled: true });
  check('custom/toggle-on', '#138 toggle on → enabled=true', t2.ok === true && (await call('GET', `${CP}/custom`)).find((c) => c.id === local.id).enabled === true, JSON.stringify(t2));

  const rm = await call('DELETE', `${CP}/custom/${customId}`);
  check('custom/remove-ok', '#137 remove → 行删（凭据已在 update 段清除）',
    rm.ok === true && (await call('GET', `${CP}/custom`)).find((c) => c.id === customId) === undefined, JSON.stringify(rm));
  const rm404 = await call('DELETE', `${CP}/custom/${customId}`);
  check('custom/remove-404', 'remove 未知 id → 404 未知自接 MCP', rm404.thrown === true && rm404.status === 404 && rm404.message === `未知自接 MCP：${customId}`, JSON.stringify(rm404));
}

// ---------------------------------------------------------------------------
// 7) legacy：#146 import-legacy（keychain 键复制，原值不删）
// ---------------------------------------------------------------------------
console.log('== 7) legacy: import-legacy ==');
{
  await keychain.set('pkulaw.token', LEGACY_TOKEN);
  const center = await call('GET', `${CP}/center`);
  const pkView = center.plugins.find((p) => p.id === 'pkulaw');
  const ydView = center.plugins.find((p) => p.id === 'yuandian');
  check('legacy/flag', 'legacyImport 视图标志：pkulaw=true（行未装 + legacy 键在）、yuandian=false、qcc=false',
    pkView.legacyImport === true && pkView.installed === false && ydView.legacyImport === false && center.plugins[0].legacyImport === false,
    JSON.stringify(center.plugins.map((p) => [p.id, p.legacyImport])));
  const noLegacy = await call('POST', `${CP}/plugins/import-legacy`, { pluginId: 'yuandian' });
  check('legacy/yuandian-409', 'yuandian 无可导入历史凭据 → 409 该插件没有可导入的历史凭据',
    noLegacy.thrown === true && noLegacy.status === 409 && noLegacy.message === '该插件没有可导入的历史凭据', JSON.stringify(noLegacy));
  const ok = await call('POST', `${CP}/plugins/import-legacy`, { pluginId: 'pkulaw' });
  check('legacy/import-ok', '#146 pkulaw 导入 → ok + 行 installed（缺省矩阵 4 server）+ 新键复制',
    ok.ok === true && mcpCenter.store.get('plugin:pkulaw', 'plugin')?.enabled === true
      && JSON.parse(mcpCenter.store.get('plugin:pkulaw', 'plugin').configJson).servers.length === 4
      && (await keychain.get('mcp.plugin.pkulaw.token')) === LEGACY_TOKEN,
    JSON.stringify(JSON.parse(mcpCenter.store.get('plugin:pkulaw', 'plugin')?.configJson ?? '{}').servers));
  check('legacy/source-kept', 'legacy 原键不删不改（pkulaw.token 仍在 = 原版同语义）', (await keychain.get('pkulaw.token')) === LEGACY_TOKEN, 'pkulaw.token kept');
  const dup = await call('POST', `${CP}/plugins/import-legacy`, { pluginId: 'pkulaw' });
  check('legacy/dup-409', '重复导入 → 409 该插件已安装', dup.thrown === true && dup.status === 409 && dup.message === '该插件已安装', JSON.stringify(dup));
  const auditLegacy = auditMounted.store.verify();
  check('legacy/audit', 'import-legacy 落 M19 哈希链（verify 通过）', auditLegacy.ok === true, JSON.stringify({ count: auditLegacy.count }));
  await call('POST', `${CP}/plugins/pkulaw/uninstall`, {});
  await keychain.delete('pkulaw.token');
  const none = await call('POST', `${CP}/plugins/import-legacy`, { pluginId: 'pkulaw' });
  check('legacy/none-409', '未检测到历史凭据 → 409 未检测到历史凭据，请直接输入',
    none.thrown === true && none.status === 409 && none.message === '未检测到历史凭据，请直接输入', JSON.stringify(none));
}

// ---------------------------------------------------------------------------
// 8) readiness：#141 状态机全链
// ---------------------------------------------------------------------------
console.log('== 8) readiness: state machine ==');
{
  const s0 = await call('GET', `${CP}/readiness`);
  check('readiness/not-installed', '空表 → not_installed（ready:false + 引导文案）',
    s0.ready === false && s0.issue === 'not_installed' && s0.title === '未安装案例 MCP' && typeof s0.guidance === 'string' && s0.guidance.includes('MCP 中心'), JSON.stringify({ issue: s0.issue, title: s0.title }));

  await call('POST', `${CP}/plugins`, { pluginId: 'qcc', fields: { apiKey: QCC_KEY } });
  const s1 = await call('GET', `${CP}/readiness`);
  check('readiness/qcc-ignored', '安装 qcc（非案例插件）→ 仍 not_installed（CASE_SEARCH_SERVER_KEYS EXACT）', s1.issue === 'not_installed', s1.issue);

  await call('POST', `${CP}/plugins`, { pluginId: 'tyc', fields: { apiKey: TYC_KEY } });
  const s1b = await call('GET', `${CP}/readiness`);
  check('readiness/tyc-ignored', '安装 tyc（非案例插件，批6-03）→ 仍 not_installed（CASE_SEARCH_SERVER_KEYS 不含 tyc）', s1b.issue === 'not_installed', s1b.issue);
  await call('POST', `${CP}/plugins/tyc/uninstall`, {});

  await call('POST', `${CP}/plugins`, { pluginId: 'yuandian', fields: { apiKey: YD_KEY } });
  await call('POST', `${CP}/plugins/yuandian/toggle`, { enabled: false });
  const s2 = await call('GET', `${CP}/readiness`);
  check('readiness/disabled', 'yuandian 安装但停用 → disabled（providers 已停用）',
    s2.issue === 'disabled' && s2.providers?.[0]?.status === '已停用', JSON.stringify(s2.providers));

  await call('POST', `${CP}/plugins/yuandian/toggle`, { enabled: true });
  await keychain.delete('mcp.plugin.yuandian.apiKey');
  const s3 = await call('GET', `${CP}/readiness`);
  check('readiness/missing-key', '启用但凭据缺失 → missing_key（providers 缺少凭据）',
    s3.issue === 'missing_key' && s3.providers?.[0]?.status === '缺少凭据', JSON.stringify(s3.providers));

  await keychain.set('mcp.plugin.yuandian.apiKey', YD_KEY);
  const s4 = await call('GET', `${CP}/readiness`);
  check('readiness/health-unavailable', '凭据在 + 健康面缺省 null → health_unavailable（不生成虚假案例）',
    s4.issue === 'health_unavailable' && s4.title === '暂时无法确认 MCP 连接状态', JSON.stringify({ issue: s4.issue, title: s4.title }));

  mcpCenter.setHealth(async () => ({}));
  const s5 = await call('GET', `${CP}/readiness`);
  check('readiness/connecting', '健康空表 → connecting（未注册到 AI 内核）',
    s5.issue === 'connecting' && s5.providers?.[0]?.status === '未注册到 AI 内核', JSON.stringify(s5.providers));

  mcpCenter.setHealth(async () => ({ yuandian: { status: 'connecting', error: '401 invalid api key' } }));
  const s6 = await call('GET', `${CP}/readiness`);
  check('readiness/needs-auth', '健康态 401 regex 命中 → needs_auth（凭据无效或需要授权）',
    s6.issue === 'needs_auth' && s6.title === '案例 MCP 的 Key 无效或已过期' && s6.providers?.[0]?.status === '凭据无效或需要授权', JSON.stringify(s6.providers));

  mcpCenter.setHealth(async () => ({ yuandian: { status: 'failed', error: 'ECONNREFUSED 127.0.0.1' } }));
  const s7 = await call('GET', `${CP}/readiness`);
  check('readiness/conn-failed', '健康态 failed → connection_failed', s7.issue === 'connection_failed' && s7.providers?.[0]?.status === '连接失败', JSON.stringify(s7.providers));

  mcpCenter.setHealth(async () => ({ yuandian: { status: 'connected' } }));
  const s8 = await call('GET', `${CP}/readiness`);
  check('readiness/ready', '健康态 connected → ready:true「案例 MCP 已连接」',
    s8.ready === true && s8.title === '案例 MCP 已连接' && s8.providers?.[0]?.status === '已连接', JSON.stringify(s8));

  await call('POST', `${CP}/plugins/yuandian/uninstall`, {});
  await call('POST', `${CP}/plugins`, { pluginId: 'pkulaw', fields: { token: PK_TOKEN }, servers: ['mcp-law-search-service'] });
  mcpCenter.setHealth(async () => ({ 'pkulaw-law-search': { status: 'connected' } }));
  const s9 = await call('GET', `${CP}/readiness`);
  check('readiness/case-service-disabled', 'pkulaw 启用+凭据在但未选案例服务 → case_service_disabled',
    s9.issue === 'case_service_disabled' && s9.providers?.[0]?.status === '未启用案例服务', JSON.stringify(s9.providers));

  mcpCenter.setHealth(null);
  await call('POST', `${CP}/plugins/pkulaw/uninstall`, {});
  await call('POST', `${CP}/plugins/qcc/uninstall`, {});
  const s10 = await call('GET', `${CP}/readiness`);
  check('readiness/back-to-clean', '清理后回到 not_installed（场景互不残留）', s10.issue === 'not_installed', s10.issue);
}

// ---------------------------------------------------------------------------
// 9) db-scan：模块 DB 字节级零明文 + keychain 正控
// ---------------------------------------------------------------------------
console.log('== 9) db-scan: byte-level no-plaintext ==');
{
  // 先留一行含 secret 的 custom（扫描对象）
  const c = await call('POST', `${CP}/custom`, {
    name: '扫描桩', endpoint: 'https://example.invalid/x', transport: 'remote',
    headers: [{ key: 'X-Secret', value: CUSTOM_SECRET, secret: true }],
  });
  const dbPath = join(dataDir, 'modules', `${MCP_CENTER_MODULE_NAME}.db`);
  const blob = ['', '-wal', '-shm'].map((sfx) => { try { return readFileSync(dbPath + sfx); } catch { return Buffer.alloc(0); } });
  const all = Buffer.concat(blob).toString('latin1');
  check('db-scan/no-plaintext', 'DB（db/-wal/-shm 拼接）字节级扫描：合成密钥值零残留（含 qcc/yuandian/tyc/pkulaw/legacy/custom 六值）',
    blob[0].length > 0 && ![QCC_KEY, YD_KEY, TYC_KEY, PK_TOKEN, LEGACY_TOKEN, CUSTOM_SECRET].some((v) => all.includes(v)),
    `bytes=${all.length}`);
  check('db-scan/keychain-positive', 'keychain stub 正控在位（证明凭据确实走密钥链而非落库）',
    (await keychain.get('pkulaw.token')) === null && [...keychain.map.values()].includes(CUSTOM_SECRET) === true && [...keychain.map.values()].includes(YD_KEY) === false,
    `keys=${[...keychain.map.keys()].length}`);
  check('db-scan/audit-clean', '审计 payload 零密钥材料（九类 kind 全查）',
    auditLog.every((a) => !JSON.stringify(a).includes('PROBE-')),
    `auditKinds=${[...new Set(auditLog.map((a) => a.kind))].sort().join(',')}`);
  await call('DELETE', `${CP}/custom/${c.id}`);
}

// ---------------------------------------------------------------------------
// 10) audit：九类 kind EXACT
// ---------------------------------------------------------------------------
console.log('== 10) audit: nine kinds EXACT ==');
{
  const kinds = new Set(auditLog.map((a) => a.kind));
  const want = ['mcp.plugin.install', 'mcp.plugin.uninstall', 'mcp.plugin.configure', 'mcp.plugin.toggle', 'mcp.plugin.import-legacy', 'mcp.custom.add', 'mcp.custom.update', 'mcp.custom.remove', 'mcp.custom.toggle'];
  check('audit/kinds', '九类 kind EXACT 沿原版 action 名', want.every((k) => kinds.has(k)), `missing=${want.filter((k) => !kinds.has(k)).join(',')}`);
}

// ---------------------------------------------------------------------------
// 11) spawn：HEAD serve-entry HTTP 全链（keychain 缺省 fail-closed over wire）
// ---------------------------------------------------------------------------
console.log('== 11) spawn: HTTP full chain (HEAD build serve-entry) ==');
{
  const spawnHeadRt = ({ port, extraEnv = {} }) => {
    const dir = mkdtempSync(join(tmpdir(), 'juscite-b5m14-rt-'));
    const child = spawn(process.execPath, [join(BUILD, 'cli', 'serve-entry.js'), '--host', '127.0.0.1', '--port', String(port), '--data-dir', dir], {
      env: {
        ...process.env, ELECTRON_RUN_AS_NODE: '1', JUSCITE_RUNTIME_TOKEN: 'probe-token-123', JUSCITE_DELEGATE: 'stub', ...extraEnv,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const rt = { child, dataDir: dir, base: `http://127.0.0.1:${port}`, token: 'probe-token-123', stdout: '', stderr: '', readyLine: null, dead: false };
    child.stdout.on('data', (d) => {
      rt.stdout += String(d);
      for (const line of String(d).split('\n')) {
        if (line.startsWith('JUSCITE_READY ')) rt.readyLine = line.slice('JUSCITE_READY '.length).trim();
      }
    });
    child.stderr.on('data', (d) => (rt.stderr += String(d)));
    child.on('exit', () => (rt.dead = true));
    return rt;
  };
  const rt = spawnHeadRt({ port: 18993 });
  try {
    const ready = await waitReady(rt, 15000);
    if (check('spawn/ready', 'stub runtime 起服就绪（JUSCITE_READY）', Boolean(ready), rt.stderr.slice(-200))) {
      const center = await req(rt, `${CP}/center`);
      check('spawn/center-200', 'HTTP GET center → 200 全量清单（firstParty 6 + remoteSlots 4 + plugins 4 + customs [] + keychain unavailable）',
        center.status === 200 && center.json?.firstParty?.length === 6 && Object.keys(center.json?.remoteSlots ?? {}).length === 4
          && center.json?.plugins?.length === 4 && Array.isArray(center.json?.customs) && center.json?.keychain === 'unavailable',
        `${center.status} ${JSON.stringify(center.json).slice(0, 160)}`);
      const readiness = await req(rt, `${CP}/readiness`);
      check('spawn/readiness-named', 'HTTP readiness → 200 issue=keychain_unavailable（fail-closed 具名 over wire）',
        readiness.status === 200 && readiness.json?.issue === 'keychain_unavailable' && readiness.json?.ready === false,
        `${readiness.status} ${JSON.stringify(readiness.json).slice(0, 120)}`);
      const health = await req(rt, `${CP}/health`);
      check('spawn/health-200', 'HTTP health → 200（mcpProvider 缺省投影投影面在）',
        health.status === 200 && typeof health.json?.ready === 'boolean' && typeof health.json?.servers === 'object',
        `${health.status} ${JSON.stringify(health.json).slice(0, 120)}`);
      const inst = await req(rt, `${CP}/plugins`, { method: 'POST', body: { pluginId: 'qcc', fields: { apiKey: 'x' } } });
      check('spawn/install-503', 'HTTP plugin install → 503 capability_unavailable（keychain 缺省 fail-closed over wire）',
        inst.status === 503 && inst.json?.code === 'capability_unavailable', `${inst.status} ${JSON.stringify(inst.json)}`);
      const customList = await req(rt, `${CP}/custom`);
      check('spawn/custom-200', 'HTTP GET custom → 200 空表', customList.status === 200 && Array.isArray(customList.json), `${customList.status} ${JSON.stringify(customList.json)}`);
    }
  } finally {
    cleanupRt(rt);
  }
}

try { rmSync(dataDir, { recursive: true, force: true }); } catch {}
process.exit(finish('probe-c3-mcp-center'));
