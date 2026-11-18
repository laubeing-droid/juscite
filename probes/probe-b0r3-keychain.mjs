#!/usr/bin/env node
/**
 * probe-b0r3-keychain — B0-R3 钥匙串还债探针（0.2.0 明文存 Key 安全倒债的闭环机检）。
 *
 * 被测链（shell-source，重建态，全部真壳 spawn）：
 *   C1 明文迁移  合成 profile（temp userData，零接触业主 profile）写明文 key →
 *               dev 壳首启后 settings 文件字节级不含明文、apiKey 字段为 `enc:` 密文；
 *   C2 解密回读  渲染端 dsGui.getSettings() 拿回的 key 与写入的明文逐字段相等
 *               （renderer/IPC 面行为不变）；二次启动同一 profile：文件仍无明文、
 *               解密面仍成立（迁移一次性完成，不丢 key、不要求重填）；
 *   C3 明文回退  JUSCITE_KEYCHAIN_OFF=1（safeStorage 不可用的等价面）→ 文件保持
 *               明文、shell.log 出现具名 fallback 行（不静默坏）；
 *   C4 重加密写  settings:set 回写新 key → 文件再次全密文（持久化路径全覆盖）。
 *
 * 运行：node probes/probe-b0r3-keychain.mjs
 *   （需先构建 shell-source out/；electron 在 shell-source/.electron-dist）
 * 杀进程纪律：按命令行匹配（--remote-debugging-port 唯一端口），不按映像名。
 * KEY 纪律：合成 key（sk-synth-*），从不打印真实 key；本探针不读 runtime/.env。
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const REPO = join(HERE, '..');
const SHELL_DIR = join(REPO, 'shell-source');
const ELECTRON = join(SHELL_DIR, '.electron-dist', 'electron.exe');
const OUT_MAIN = join(SHELL_DIR, 'out', 'main', 'index.js');
const WORKSPACE = join(REPO, '..');
const require = createRequire(join(WORKSPACE, '.tools', 'package.json'));
const { chromium } = require('playwright-core');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function makeChecks() {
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
  return { check, finish, results };
}
const { check, finish } = makeChecks();

if (!existsSync(ELECTRON) || !existsSync(OUT_MAIN)) {
  console.error('FAIL: shell-source out/ or .electron-dist missing; build first (tsc -p tsconfig.node.json + build-preload)');
  process.exit(1);
}

/** 杀进程：按命令行匹配（唯一 CDP 端口），绝不按映像名误杀其他 electron。 */
function killByPort(port) {
  const match = `--remote-debugging-port=${port}`;
  const ps = `Get-CimInstance Win32_Process -Filter "Name='electron.exe'" | Where-Object { $_.CommandLine -like '*${match}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
  spawnSync('powershell', ['-NoProfile', '-Command', ps], { stdio: 'ignore', timeout: 30_000 });
}

/** 等到 CDP 端口真正释放（防旧实例半死态被下一轮 attach 命中）。 */
async function waitPortFree(port, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(800) });
      void res;
    } catch {
      return true; // connect refused = port free
    }
    await sleep(400);
  }
  return false;
}

/**
 * Electron safeStorage（Chromium os_crypt）的 AES 密钥落在 userData/Local State
 * （DPAPI 包裹），且由 ImportantFileWriter 惰性落盘（默认 ~10s）。杀进程前必须
 * 等它落盘，否则密钥随进程死亡 → 密文成孤儿（boot2 解密必败）。这也是生产语义：
 * 迁移后头几秒内被强杀的极端场景按 fail-closed 处理（具名解密失败 + 用户重填）。
 */
async function waitLocalState(profileDir, timeoutMs = 30_000) {
  const target = join(profileDir, 'Local State');
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(target)) return true;
    await sleep(500);
  }
  return existsSync(target);
}

/** 优雅关停：先 CDP Browser.close（Chromium 走干净退出、刷盘），再兜底按命令行杀。 */
async function shutdownShell(browser, profileDir, port) {
  await browser?.close().catch(() => {});
  await sleep(800);
  killByPort(port);
  await waitPortFree(port);
}

const SYNTH_RUNTIME_KEY = 'sk-synth-runtime-0123456789abcdef-B0R3';
const SYNTH_PROVIDER_KEY = 'sk-synth-provider-fedcba9876543210-B0R3';

function writeSyntheticProfile(profileDir) {
  mkdirSync(profileDir, { recursive: true });
  writeFileSync(join(profileDir, 'juscite-settings.json'), JSON.stringify({
    version: 1,
    agents: { juscite: { apiKey: SYNTH_RUNTIME_KEY, autoStart: false, insecure: true } },
    provider: { apiKey: SYNTH_PROVIDER_KEY },
  }, null, 2));
}

async function bootShell({ profileDir, port, extraEnv = {} }) {
  const env = { ...process.env, JUSCITE_USER_DATA_DIR: profileDir, ...extraEnv };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(ELECTRON, ['.', `--remote-debugging-port=${port}`], {
    cwd: SHELL_DIR,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const chunks = [];
  child.stdout.on('data', (d) => chunks.push(d));
  child.stderr.on('data', (d) => chunks.push(d));
  child.__log = () => Buffer.concat(chunks).toString('utf8');
  // CDP attach (page world), then wait for the bridge
  const deadline = Date.now() + 90_000;
  let page = null;
  let browser = null;
  let lastErr = '';
  while (Date.now() < deadline) {
    try {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
      const pages = browser.contexts()[0]?.pages() ?? [];
      page = pages.find((p) => /index\.html|workbench/i.test(p.url())) ?? pages[0] ?? null;
      if (page) {
        const hasBridge = await page.evaluate(() => typeof window.dsGui !== 'undefined').catch(() => false);
        if (hasBridge) break;
      }
      lastErr = `pages=${pages.length}`;
    } catch (e) {
      lastErr = String(e?.message ?? e).slice(0, 120);
    }
    await sleep(700);
  }
  if (!page) throw new Error(`CDP attach failed within 90s: ${lastErr}`);
  return { child, browser, page, log: () => child.__log() };
}

async function readSettingsFace(page) {
  return page.evaluate(async () => {
    const s = await window.dsGui.getSettings();
    return {
      runtimeKey: s?.agents?.juscite?.apiKey ?? null,
      providerKey: s?.provider?.apiKey ?? null,
    };
  });
}

const root = mkdtempSync(join(tmpdir(), 'juscite-probe-b0r3-'));
let port = 9371;
try {
  // ---- C1 + C2a: plaintext -> enc: migration on first boot -----------------
  const profileA = join(root, 'profileA');
  writeSyntheticProfile(profileA);
  const boot1 = await bootShell({ profileDir: profileA, port });
  const fileAfterBoot1 = readFileSync(join(profileA, 'juscite-settings.json'), 'utf8');
  check('C1a-file-no-plaintext', '迁移后 settings 文件字节级不含明文 key',
    !fileAfterBoot1.includes(SYNTH_RUNTIME_KEY) && !fileAfterBoot1.includes(SYNTH_PROVIDER_KEY),
    `runtimeKeyLeaked=${fileAfterBoot1.includes(SYNTH_RUNTIME_KEY)} providerKeyLeaked=${fileAfterBoot1.includes(SYNTH_PROVIDER_KEY)}`);
  const encCount = (fileAfterBoot1.match(/"enc:[A-Za-z0-9+/=]+"/g) ?? []).length;
  check('C1b-file-enc-fields', '迁移后 apiKey 字段为 enc: 前缀密文（2 个字段）', encCount === 2, `encFields=${encCount}`);
  const face1 = await readSettingsFace(boot1.page);
  check('C2a-decrypt-runtime', '渲染面 agents.juscite.apiKey 解密回读=写入明文', face1.runtimeKey === SYNTH_RUNTIME_KEY,
    `got=${face1.runtimeKey === SYNTH_RUNTIME_KEY ? 'match' : `len=${String(face1.runtimeKey ?? '').length}`}`);
  check('C2b-decrypt-provider', '渲染面 provider.apiKey 解密回读=写入明文', face1.providerKey === SYNTH_PROVIDER_KEY,
    `got=${face1.providerKey === SYNTH_PROVIDER_KEY ? 'match' : `len=${String(face1.providerKey ?? '').length}`}`);

  // settings:set round-trip re-encrypts (C4) while the face stays plaintext
  const newKey = 'sk-synth-rotated-9988776655443322';
  await boot1.page.evaluate(async (k) => {
    await window.dsGui.setSettings({ agents: { juscite: { apiKey: k } } });
  }, newKey);
  const fileAfterSet = readFileSync(join(profileA, 'juscite-settings.json'), 'utf8');
  check('C4a-set-reencrypts', 'settings:set 回写后文件仍全密文（无明文）',
    !fileAfterSet.includes(newKey) && !fileAfterSet.includes(SYNTH_PROVIDER_KEY) && !fileAfterSet.includes(SYNTH_RUNTIME_KEY),
    `newKeyLeaked=${fileAfterSet.includes(newKey)}`);
  const face1b = await readSettingsFace(boot1.page);
  check('C4b-set-face-roundtrip', 'settings:set 后渲染面拿到新明文 key', face1b.runtimeKey === newKey,
    `got=${face1b.runtimeKey === newKey ? 'match' : 'mismatch'}`);
  const shellLogA = existsSync(join(profileA, 'shell.log')) ? readFileSync(join(profileA, 'shell.log'), 'utf8') : '';
  check('C1c-migration-named', '迁移动具有具名日志（keychain migrated 行）',
    shellLogA.includes('migrated') && shellLogA.includes('apiKey'),
    shellLogA.split(/\r?\n/).filter((l) => l.includes('keychain')).length > 0 ? 'named-lines-present' : 'shell.log-empty');
  check('T0-key-file-flushed', 'os_crypt 密钥载体 userData/Local State 已落盘（跨启动可解密的前提）',
    await waitLocalState(profileA));
  await shutdownShell(boot1.browser, profileA, port);
  check('T1-port-freed', 'kill 后 CDP 端口释放（防旧实例半死态）', await waitPortFree(port));

  // ---- C2c: second boot over the SAME profile — decrypt face persists, no
  // plaintext returns, migration does not re-run (no plaintext rewrite) ------
  const boot2 = await bootShell({ profileDir: profileA, port });
  const fileAfterBoot2 = readFileSync(join(profileA, 'juscite-settings.json'), 'utf8');
  check('C2c-second-boot-no-plaintext', '二次启动后文件仍无明文（迁移不回退）',
    !fileAfterBoot2.includes(newKey) && !fileAfterBoot2.includes(SYNTH_RUNTIME_KEY) && !fileAfterBoot2.includes(SYNTH_PROVIDER_KEY));
  // 解密面：轮询等 vendor 首挂 setSettings 风暴过境（它可能整体替换 provider 键，
  // 这属 vendor 行为；agents 行由壳持有，本探针以此行为解密回读锚点）。
  let face2 = await readSettingsFace(boot2.page);
  const t2 = Date.now();
  while (face2.runtimeKey !== newKey && Date.now() - t2 < 15_000) {
    await sleep(800);
    face2 = await readSettingsFace(boot2.page);
  }
  const encLeak = String(face2.runtimeKey ?? '').startsWith('enc:') || String(face2.providerKey ?? '').startsWith('enc:');
  check('C2d-second-boot-roundtrip', '二次启动解密面仍成立（agents 行=新 key，不丢、无需重填）',
    face2.runtimeKey === newKey, `runtime=${face2.runtimeKey === newKey} providerObservedLen=${String(face2.providerKey ?? '').length}`);
  check('C2e-no-enc-to-renderer', '渲染面永不收到 enc: 密文（解密面完备）', !encLeak);
  const shellLogA2 = readFileSync(join(profileA, 'shell.log'), 'utf8');
  check('C2f-second-boot-decrypt-log', '二次启动有具名解密日志（decrypted N 行）',
    /decrypted \d+ apiKey field/.test(shellLogA2),
    shellLogA2.split(/\r?\n/).filter((l) => l.includes('decrypted')).slice(-1).join(' | ').slice(0, 200));
  await shutdownShell(boot2.browser, profileA, port);

  // ---- C3: keychain unavailable => plaintext at rest + NAMED log line ------
  const profileB = join(root, 'profileB');
  writeSyntheticProfile(profileB);
  const boot3 = await bootShell({ profileDir: profileB, port, extraEnv: { JUSCITE_KEYCHAIN_OFF: '1' } });
  const fileB = readFileSync(join(profileB, 'juscite-settings.json'), 'utf8');
  const encApiKeyInFile = fileB.includes('"apiKey": "enc:') || fileB.includes('"apiKey":"enc:');
  check('C3a-fallback-plaintext', 'KEYCHAIN_OFF 下文件保持明文（回退明文，apiKey 字段无 enc: 密文）',
    fileB.includes(SYNTH_RUNTIME_KEY) && !encApiKeyInFile,
    `hasPlaintext=${fileB.includes(SYNTH_RUNTIME_KEY)} encApiKey=${encApiKeyInFile}`);
  const face3 = await readSettingsFace(boot3.page);
  check('C3b-fallback-face', 'KEYCHAIN_OFF 下渲染面照常拿到明文 key', face3.runtimeKey === SYNTH_RUNTIME_KEY);
  await sleep(1200); // let the async log sink flush
  const shellLogB = existsSync(join(profileB, 'shell.log')) ? readFileSync(join(profileB, 'shell.log'), 'utf8') : '';
  check('C3c-fallback-named-log', '回退具有具名日志（keychain fallback 行，不静默）',
    shellLogB.includes('PLAINTEXT at rest') || shellLogB.includes('falls back to PLAINTEXT'),
    shellLogB.split(/\r?\n/).filter((l) => l.includes('keychain')).slice(0, 1).join(' | ').slice(0, 200));
  await shutdownShell(boot3.browser, profileB, port);
} catch (err) {
  console.error('[fatal]', err?.stack ?? String(err));
  check('fatal', 'probe crashed', false, String(err?.message ?? err));
} finally {
  killByPort(port);
  await sleep(500);
  try { rmSync(root, { recursive: true, force: true }); } catch { /* temp dir disposable */ }
}
process.exit(finish('probe-b0r3-keychain'));
