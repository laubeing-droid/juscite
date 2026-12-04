#!/usr/bin/env node
// @cat:一次性
// OLD_UNSAFE_NOT_RUN: historical Electron35/product-main startup and retired R
// secret routes. Its claimed profile isolation is insufficient under the current
// user boundary. Do not execute; current partial coverage is in native key-compat,
// native configuration and isolated miniature Electron probes. No equivalence or
// old ciphertext/installed upgrade acceptance is claimed by this classification.
throw new Error('old_unsafe_probe_retired: Electron35/product-main and retired R secret routes; installed migration NOT_RUN');
/**
 * probe-b2-03-keychain-bridge — 批2-03（issue #14）keychain 密文桥生产装配探针。
 *
 * 被测链（真壳 spawn，B0-R3 口径：壳进程持有 safeStorage，密文真源壳侧落盘）：
 *   Electron 壳（temp userData/dataDir，零接触业主 profile）
 *     → spawn runtime 子进程（stdio 第 4 通道 'ipc' + 密文桥装配）
 *       → settings(M16)/privacy(M07)/mcp(M14) 三模块密文域 HTTP 面（runtime 127.0.0.1）。
 *
 * 断言面（作业书 DoD 逐项）：
 *   A 桥装配正向   三模块密文写面探针翻正向（503 → 200）+ runtime 具名装配行
 *                  「host.keychain bridge wired」（shell.log 经 runtime stdout 转发）；
 *   B 壳侧加密落盘 secrets.json 只见 runtime.* 前缀键 + base64 密文（DPAPI blob）；
 *   C 壳侧加密回读 M07 规则值经数据密钥解密投影回期望掩面（跨壳 safeStorage
 *                  解密回读成立的直接证明）；二次启动同 profile：present/configured/
 *                  掩面全部成立（密文跨启动可解、密钥不重建不丢——迁移一次性）；
 *   D 无明文落盘负向 userData + runtime dataDir 两树全文件字节级扫描，
 *                  三个合成值零命中（B0-R3 口径；含 SQLite .db/-wal/-shm 与日志）。
 *
 * 运行：node probes/probe-b2-03-keychain-bridge.mjs
 *   （需先构建：runtime tsc → 同步 shell-source/juscite/dist；shell-source npm run build）
 * 杀进程纪律：按命令行匹配（壳 = 唯一 CDP 端口；runtime 子 = ELECTRON_RUN_AS_NODE
 *   的 serve-entry.js + --data-dir 标记），绝不按映像名。
 * KEY 纪律：合成值（SYNTH-*），从不打印真实凭据；本探针不读 runtime/.env。
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const REPO = join(HERE, '..');
const SHELL_DIR = join(REPO, 'shell-source');
const ELECTRON = join(SHELL_DIR, '.electron-dist', 'electron.exe');
const OUT_MAIN = join(SHELL_DIR, 'out', 'main', 'index.js');
const RUNTIME_PORT = 9461;
const CDP_PORT = 9462;

if (!existsSync(ELECTRON) || !existsSync(OUT_MAIN)) {
  console.error('FAIL: shell out/ or .electron-dist missing; build first (shell-source npm run build; runtime tsc + sync to shell-source/juscite/dist)');
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function makeChecks() {
  const results = [];
  const check = (id, desc, ok, detail) => {
    results.push({ id, ok });
    console.log(`${ok ? 'PASS' : 'FAIL'} [${id}] ${desc}${detail !== undefined && detail !== '' ? ` :: ${detail}` : ''}`);
    return ok;
  };
  const finish = (label) => {
    const failed = results.filter((r) => !r.ok);
    console.log(failed.length === 0 ? `\n${label}: ALL PASS (${results.length} checks)` : `\n${label}: ${failed.length} FAILED of ${results.length}`);
    return failed.length === 0 ? 0 : 1;
  };
  return { check, finish, results };
}
const { check, finish } = makeChecks();

// ---- 合成材料（全部 SYNTH 命名，零真实凭据） --------------------------------
const SYNTH_M16 = 'SYNTH-M16-secret-b203-0123456789abcdef';
const SYNTH_RULE = 'SYNTH-RULE-mobile-13800000000-b203';
const SYNTH_TOKEN = 'SYNTH-PKULAW-token-b203-fedcba9876543210';
const M16_SECRET_NAME = 'juscite-probe.b2-03.synth-key';
const SHELL_KEY_M16 = `runtime.${M16_SECRET_NAME}`;
const SHELL_KEY_DATAKEY = 'runtime.redaction.dataKey.v1';
const SHELL_KEY_TOKEN = 'runtime.mcp.plugin.pkulaw.token';
const ALL_SYNTH = [
  ['M16', SYNTH_M16],
  ['M07-rule', SYNTH_RULE],
  ['M14-token', SYNTH_TOKEN],
];

/** 值掩面投影（privacy-vault rulePreview 同构，探针自算期望）。 */
const preview = (v) => (v.length <= 2 ? '••' : `${v.slice(0, 1)}${'•'.repeat(Math.min(6, v.length - 2))}${v.slice(-1)}`);

// ---- 杀进程（按命令行匹配，绝不按映像名） ------------------------------------
function killByMarker(psMatchExpr) {
  const ps = `Get-CimInstance Win32_Process | Where-Object { ${psMatchExpr} } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
  spawnSync('powershell', ['-NoProfile', '-Command', ps], { stdio: 'ignore', timeout: 30_000 });
}
const killShellByCdp = (port) =>
  killByMarker(`$_.Name -eq 'electron.exe' -and $_.CommandLine -like '*--remote-debugging-port=${port}*'`);
const killRuntimeByDataDir = (dataDir) =>
  killByMarker(`$_.Name -eq 'electron.exe' -and $_.CommandLine -like '*serve-entry.js*' -and $_.CommandLine -like '*${dataDir}*'`);

async function waitHttpGone(url, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { await fetch(url, { signal: AbortSignal.timeout(800) }); } catch { return true; }
    await sleep(400);
  }
  return false;
}

async function waitLocalState(profileDir, timeoutMs = 30_000) {
  const target = join(profileDir, 'Local State');
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(target)) return true;
    await sleep(500);
  }
  return existsSync(target);
}

/** 读 shell.log（异步 LogSink：轮询具名行在位）。 */
async function waitLogLine(profileDir, needle, timeoutMs = 12_000) {
  const target = join(profileDir, 'shell.log');
  const deadline = Date.now() + timeoutMs;
  let last = '';
  while (Date.now() < deadline) {
    if (existsSync(target)) {
      const text = readFileSync(target, 'utf8');
      if (text.includes(needle)) return true;
      last = text.length;
    }
    await sleep(500);
  }
  console.error(`  [log-wait] needle not found after ${timeoutMs}ms: ${needle} (logBytes=${last})`);
  return false;
}

function shellLog(profileDir) {
  const target = join(profileDir, 'shell.log');
  return existsSync(target) ? readFileSync(target, 'utf8') : '';
}

async function bootShell({ profileDir, dataDir }) {
  mkdirSync(profileDir, { recursive: true });
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(join(profileDir, 'juscite-settings.json'), JSON.stringify({
    version: 1,
    agents: { juscite: { port: RUNTIME_PORT, autoStart: true, insecure: true, dataDir, apiKey: '', baseUrl: '' } },
    provider: {},
  }, null, 2));
  const env = { ...process.env, JUSCITE_USER_DATA_DIR: profileDir };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(ELECTRON, ['.', `--remote-debugging-port=${CDP_PORT}`], {
    cwd: SHELL_DIR,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const chunks = [];
  child.stdout.on('data', (d) => chunks.push(d));
  child.stderr.on('data', (d) => chunks.push(d));
  child.__log = () => Buffer.concat(chunks).toString('utf8');
  // 等 runtime /health（壳 spawn 链就绪的直接判据；90s 与 b0r3 同上界）
  const health = `http://127.0.0.1:${RUNTIME_PORT}/health`;
  const deadline = Date.now() + 90_000;
  let healthy = false;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(health, { signal: AbortSignal.timeout(1500) });
      if (res.ok) { healthy = true; break; }
    } catch { /* booting */ }
    await sleep(700);
  }
  return { child, healthy };
}

async function rt(method, path, body) {
  const res = await fetch(`http://127.0.0.1:${RUNTIME_PORT}${path}`, {
    method,
    headers: { 'content-type': 'application/json', host: '127.0.0.1' },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(15_000),
  });
  let json = null;
  try { json = JSON.parse(await res.text()); } catch { /* non-JSON error face */ }
  return { status: res.status, ok: res.ok, body: json };
}

/** 递归全文件字节扫描（userData + dataDir 两树；含 .db/-wal/-shm/log/json）。 */
function scanTreeForPlaintext(root, needles) {
  const hits = [];
  if (!existsSync(root)) return hits;
  const walk = (dir) => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, ent.name);
      if (ent.isDirectory()) { walk(full); continue; }
      let buf;
      try { if (statSync(full).size > 8 * 1024 * 1024) continue; buf = readFileSync(full); } catch { continue; }
      for (const [tag, value] of needles) {
        if (buf.includes(Buffer.from(value, 'utf8'))) hits.push(`${tag}@${full.replace(root, '')}`);
      }
    }
  };
  walk(root);
  return hits;
}

const root = mkdtempSync(join(tmpdir(), 'juscite-probe-b203-'));
const profileA = join(root, 'profileA');
const dataDirA = join(root, 'dataA');
let booted = null;
try {
  // ---- A) 桥装配 + 三模块密文写面正向（boot1） ------------------------------
  booted = await bootShell({ profileDir: profileA, dataDir: dataDirA });
  check('A0-runtime-healthy', '真壳 spawn 链就绪（壳 → runtime /health ok）', booted.healthy, `health=http://127.0.0.1:${RUNTIME_PORT}/health`);
  check('A0-bridge-named-line', 'runtime 具名装配行在位（host.keychain bridge wired，经 shell.log 转发）',
    await waitLogLine(profileA, 'host.keychain bridge wired'), 'needle=host.keychain bridge wired');

  // A1 M16 settings secrets set/get（503 → positive）
  const m16set = await rt('POST', `/v1/juscite.settings.book/secrets/${M16_SECRET_NAME}`, { value: SYNTH_M16 });
  check('A1-m16-set-positive', 'M16 POST secrets → 200 {stored:true, keychain:available}（原 503 具名拒绝面翻正）',
    m16set.status === 200 && m16set.body?.stored === true && m16set.body?.keychain === 'available', JSON.stringify(m16set.body));
  const m16get = await rt('GET', `/v1/juscite.settings.book/secrets/${M16_SECRET_NAME}`);
  check('A1-m16-get-present', 'M16 GET secrets → {present:true}（存在性经壳解密回读投影；值不出面）',
    m16get.status === 200 && m16get.body?.present === true, JSON.stringify(m16get.body));

  // A2 M07 privacy rule create（value_cipher 落 DB；数据密钥经 keychain 取得/创建）
  const m07create = await rt('POST', '/v1/juscite.privacy.vault/rules', {
    scope: 'global', kind: 'blacklist', entityType: 'mobile', value: SYNTH_RULE, note: 'b2-03 synth',
  });
  check('A2-m07-rule-create', 'M07 POST rules → 200 {ok:true,id}（value_cipher 密文落库，数据密钥经桥落壳侧）',
    m07create.status === 200 && m07create.body?.ok === true && typeof m07create.body?.id === 'string', JSON.stringify({ status: m07create.status, body: m07create.body }));

  // A3 M14 mcp plugin install（required secret → keychain）
  const m14install = await rt('POST', '/v1/juscite.mcp.center/plugins', { pluginId: 'pkulaw', fields: { token: SYNTH_TOKEN } });
  check('A3-m14-install-positive', 'M14 POST plugins(pkulaw) → 200 {ok:true}（token 经桥落壳侧 safeStorage）',
    m14install.status === 200 && m14install.body?.ok === true, JSON.stringify({ status: m14install.status, body: m14install.body }));
  const m14center = await rt('GET', '/v1/juscite.mcp.center/center');
  const pkulawView = (m14center.body?.plugins ?? []).find((p) => p?.id === 'pkulaw');
  check('A3-m14-configured', 'M14 GET center → pkulaw token configured:true（keychain has 解密回读投影）',
    m14center.status === 200 && pkulawView?.secrets?.token?.configured === true,
    `configured=${pkulawView?.secrets?.token?.configured}`);

  // ---- B) 壳侧加密落盘形状 ---------------------------------------------------
  const secretsPath = join(profileA, 'secrets.json');
  const secretsRaw = existsSync(secretsPath) ? readFileSync(secretsPath, 'utf8') : '';
  let secretsDoc = null;
  try { secretsDoc = JSON.parse(secretsRaw); } catch { /* covered by next check */ }
  const entries = secretsDoc?.entries ?? {};
  check('B1-secrets-file-exists', '壳侧密文真源 <userData>/secrets.json 在位', secretsDoc !== null, secretsPath);
  for (const [key] of [[SHELL_KEY_M16], [SHELL_KEY_DATAKEY], [SHELL_KEY_TOKEN]]) {
    const blob = entries[key];
    let decodedLen = 0;
    let decodeOk = false;
    try { decodedLen = Buffer.from(String(blob ?? ''), 'base64').length; decodeOk = decodedLen > 0; } catch { decodeOk = false; }
    check(`B1-enc:${key}`, `secrets.json[${key}] 为非空 base64 密文（safeStorage blob）`,
      typeof blob === 'string' && blob.length > 0 && decodeOk && !String(blob).includes('SYNTH-'), `blobLen=${String(blob ?? '').length} decoded=${decodedLen}`);
  }
  check('B1-no-plaintext-keys-side', 'secrets.json 全文不含任一合成明文值（壳侧只落密文）',
    ALL_SYNTH.every(([, v]) => !secretsRaw.includes(v)), '');

  // ---- C) 壳侧加密回读（B0-R3 口径：跨壳解密回读 + 二次启动不丢 key） --------
  const m07list = await rt('GET', '/v1/juscite.privacy.vault/rules');
  const ruleRow = (m07list.body?.rules ?? [])[0];
  check('C1-m07-decrypt-roundtrip', 'M07 GET rules → valuePreview == 掩面期望（数据密钥经壳 safeStorage 解密回读成立）',
    m07list.status === 200 && ruleRow?.valuePreview === preview(SYNTH_RULE),
    `preview=${String(ruleRow?.valuePreview).slice(0, 24)} expected=${preview(SYNTH_RULE).slice(0, 24)}`);

  check('T0-local-state-flushed', 'os_crypt 密钥载体 userData/Local State 已落盘（二次启动可解密的前提）',
    await waitLocalState(profileA));
  // 关停 boot1（壳按 CDP 端口标记；runtime 子按 --data-dir 标记）
  booted.child.kill();
  killShellByCdp(CDP_PORT);
  killRuntimeByDataDir(dataDirA);
  check('T1-ports-freed', '关停后 runtime 端口释放（防旧实例半死态污染二次启动）',
    await waitHttpGone(`http://127.0.0.1:${RUNTIME_PORT}/health`));
  await sleep(1200); // LogSink 异步队列落盘余量

  const boot2 = await bootShell({ profileDir: profileA, dataDir: dataDirA }); // 同 profile 同 dataDir
  check('C2-second-boot-healthy', '二次启动（同 profile/dataDir）壳链就绪', boot2.healthy, '');
  const m16get2 = await rt('GET', `/v1/juscite.settings.book/secrets/${M16_SECRET_NAME}`);
  check('C2-m16-present-persists', '二次启动 M16 GET → present:true（密文跨启动可解、不丢、不要求重填）',
    m16get2.status === 200 && m16get2.body?.present === true, JSON.stringify(m16get2.body));
  const m07list2 = await rt('GET', '/v1/juscite.privacy.vault/rules');
  const ruleRow2 = (m07list2.body?.rules ?? [])[0];
  check('C2-m07-decrypt-persists', '二次启动 M07 rules 掩面仍成立（数据密钥不重建、老密文仍可解）',
    m07list2.status === 200 && ruleRow2?.valuePreview === preview(SYNTH_RULE),
    `preview=${String(ruleRow2?.valuePreview).slice(0, 24)}`);
  const m14center2 = await rt('GET', '/v1/juscite.mcp.center/center');
  const pkulawView2 = (m14center2.body?.plugins ?? []).find((p) => p?.id === 'pkulaw');
  check('C2-m14-configured-persists', '二次启动 M14 pkulaw token configured:true（凭据面跨启动成立——批3 yuandian/qcc 依赖解锁）',
    m14center2.status === 200 && pkulawView2?.secrets?.token?.configured === true,
    `configured=${pkulawView2?.secrets?.token?.configured}`);

  // ---- D) 无明文落盘负向（字节级，两树全文件） -------------------------------
  const hitsA = scanTreeForPlaintext(profileA, ALL_SYNTH);
  check('D1-no-plaintext-userdata', `userData 树全文件字节级零明文命中（settings/secrets/log/Local State…）`, hitsA.length === 0,
    hitsA.slice(0, 6).join(', ') || '0 hits');
  const hitsB = scanTreeForPlaintext(dataDirA, ALL_SYNTH);
  check('D2-no-plaintext-datadir', `runtime dataDir 树全文件字节级零明文命中（*.db/-wal/-shm：M16 不落库、M07 只 value_cipher、M14 config_json 只非密值）`,
    hitsB.length === 0, hitsB.slice(0, 6).join(', ') || '0 hits');
  // DB 直查双保险：M07 表里 value 明文列不存在（value_cipher 基64密文非明文）
  const m07again = await rt('GET', '/v1/juscite.privacy.vault/rules');
  check('D3-m07-face-no-value', 'M07 rules 面投影不含原值（只 valuePreview 掩面）——值零出面',
    m07again.status === 200 && !(JSON.stringify(m07again.body) ?? '').includes(SYNTH_RULE), '');

  // 关停 boot2
  boot2.child.kill();
  killShellByCdp(CDP_PORT);
  killRuntimeByDataDir(dataDirA);
  await waitHttpGone(`http://127.0.0.1:${RUNTIME_PORT}/health`);
} catch (err) {
  console.error('[fatal]', err?.stack ?? String(err));
  check('fatal', 'probe crashed', false, String(err?.message ?? err));
} finally {
  killShellByCdp(CDP_PORT);
  if (booted) killRuntimeByDataDir(dataDirA);
  killShellByCdp(CDP_PORT);
  await sleep(500);
  try { rmSync(root, { recursive: true, force: true }); } catch { /* temp dir disposable */ }
}
process.exit(finish('probe-b2-03-keychain-bridge'));
