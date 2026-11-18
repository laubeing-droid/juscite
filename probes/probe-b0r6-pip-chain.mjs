#!/usr/bin/env node
/**
 * probe-b0r6-pip-chain — B0-R6 脱敏依赖链探针（ISSUES-01 闭环机检，零接触业主仓）。
 *
 * 被测链：runtime/server/data-compliance.ts 的 pip 安装链（重建栈中脱敏页环境链在
 * runtime /data-compliance/*，壳 vendor 仅渲染 reason/fix 文案——非 vendor-blocked）。
 * 全部用合成 webRoot（temp 目录 + 假 compliance_worker.py）与合成 requirements，
 * Python 解释器用产品自带 office-runtime CPython 3.11（只执行、不改动）。
 *
 * 断言组：
 *   U/  单元面：resolvePipIndexCandidates（JUSCITE_PIP_INDEX_URL 覆盖居首 + trusted-host
 *       + 去重 + pip 自身配置位次）、splitRequirements（重型拆行）、pipIndexArgs。
 *   C1/ 离线兜底：预置 wheel（repromats/pip-wheels/six）+ 断网环境变量（死代理）→
 *       安装链 --no-index --find-links 一步收敛：environment ok=true、core marker
 *       在、venv 可 import six、pip 日志首个尝试=离线 wheel 包。
 *   C2/ 在线链：PIP_CONFIG_FILE 指向 aliyun 镜像（用户自有 pip 配置位）→ 第一次
 *       尝试即收敛（线上可达源被尊重）。
 *   C3/ 诚实失败：JUSCITE_PIP_INDEX_URL=死地址 + 不存在的包 + 断网 → reason 含
 *       「已依次尝试」「均未成功」「JUSCITE_PIP_INDEX_URL」提示（不静默坏）。
 *   C4/ 重型拆分：requirements 含 paddlepaddle/paddleocr → core 先收敛可用（marker
 *       + ok=true），heavy(best-effort) 在断网下快速具名失败、不阻塞页面可用。
 *
 * 运行：node probes/probe-b0r6-pip-chain.mjs（需先 npm run build 于 runtime/）
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, copyFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const REPO = join(HERE, '..');
const OFFICE_PY = join(REPO, 'packaging', 'out', 'app-dir', 'resources', 'office-runtime', 'python', 'python.exe');
const SIX_WHEEL_DIR = join(HERE, 'repromats', 'pip-wheels');
const DIST = join(REPO, 'runtime', 'dist', 'server', 'data-compliance.js');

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

if (!existsSync(DIST)) {
  console.error('FAIL: runtime/dist/server/data-compliance.js missing; build runtime first');
  process.exit(1);
}
if (!existsSync(OFFICE_PY)) {
  console.error('FAIL: bundled office-runtime python not found');
  process.exit(1);
}
const sixWheels = existsSync(SIX_WHEEL_DIR) ? readdirSync(SIX_WHEEL_DIR).filter((n) => n.endsWith('.whl')) : [];
if (sixWheels.length === 0) {
  console.error('FAIL: probes/repromats/pip-wheels has no .whl fixture (need six wheel)');
  process.exit(1);
}

const dc = await import(pathToFileURL(DIST).href);
const DEAD_PROXY = 'http://127.0.0.1:9';
const DEAD_INDEX = 'http://127.0.0.1:9/simple';
const PROXY_KEYS = ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy'];

/** Force a hermetic no-network environment for pip children (fast, dead proxy). */
function killNetwork() {
  for (const key of PROXY_KEYS) process.env[key] = DEAD_PROXY;
}
function restoreNetworkDefaults() {
  for (const key of PROXY_KEYS) delete process.env[key];
}

function synthWebRoot(rootDir) {
  const webRoot = join(rootDir, 'data-compliance-web');
  mkdirSync(webRoot, { recursive: true });
  writeFileSync(join(webRoot, 'compliance_worker.py'), '# synthetic probe stub\n', 'utf8');
  return webRoot;
}

function writeRequirements(webRoot, lines) {
  writeFileSync(join(webRoot, 'requirements.txt'), `${lines.join('\n')}\n`, 'utf8');
}

function stageWheels(webRoot) {
  // 产品资源位形态：<webRoot>/pip-wheels（requirements 同树），顺带验证该解析路径
  const wheels = join(webRoot, 'pip-wheels');
  mkdirSync(wheels, { recursive: true });
  for (const name of sixWheels) copyFileSync(join(SIX_WHEEL_DIR, name), join(wheels, name));
  return wheels;
}

function envLogOf(dataDir) {
  const p = join(dataDir, 'logs', 'data-compliance-env.log');
  return existsSync(p) ? readFileSync(p, 'utf8') : '';
}

async function pollEnvironment(svc, { timeoutMs = 240_000 } = {}) {
  const t0 = Date.now();
  let last = null;
  while (Date.now() - t0 < timeoutMs) {
    last = await svc.checkEnvironment();
    if (last.ok || (!last.installing && last.reason)) return { ...last, waitedMs: Date.now() - t0 };
    await sleep(700);
  }
  return { ...last, waitedMs: Date.now() - t0, timedOut: true };
}

async function newService(rootDir, webRoot) {
  const { DataComplianceTaskService } = dc;
  return new DataComplianceTaskService({
    dataDir: join(rootDir, 'data'),
    webRoot,
    logDir: join(rootDir, 'data', 'logs'),
  });
}

const prevEnv = { ...process.env };
process.env.COMPLIANCEAI_PYTHON = OFFICE_PY;
const root = mkdtempSync(join(tmpdir(), 'juscite-probe-b0r6-'));
try {
  // ---- U/: pure units ------------------------------------------------------
  const overrideOnly = dc.resolvePipIndexCandidates({ JUSCITE_PIP_INDEX_URL: 'https://override.example/simple' });
  check('U1-override-first', 'JUSCITE_PIP_INDEX_URL 覆盖居首且 trusted-host',
    overrideOnly[0]?.label === 'override.example' && overrideOnly[0]?.trustedHost === true,
    JSON.stringify(overrideOnly.slice(0, 2)));
  const withUserConfig = dc.resolvePipIndexCandidates({ PIP_INDEX_URL: 'https://user.example/simple' });
  const cfgIdx = withUserConfig.findIndex((c) => c.indexUrl === null);
  check('U2-user-config-position', '用户自有 pip 配置参与候选（无覆盖时列于镜像之前——0.2.0 同序）',
    cfgIdx === 0 && withUserConfig.filter((c) => c.indexUrl === null).length === 1 && withUserConfig.length > 1,
    JSON.stringify(withUserConfig.map((c) => c.label)));
  const noDup = dc.resolvePipIndexCandidates({ JUSCITE_PIP_INDEX_URL: 'https://pypi.tuna.tsinghua.edu.cn/simple' });
  check('U3-dedupe', '覆盖与默认镜像重复时去重',
    noDup.filter((c) => c.label === 'pypi.tuna.tsinghua.edu.cn').length === 1,
    JSON.stringify(noDup.map((c) => c.label)));
  const trustedArgs = dc.resolvePipIndexCandidates({ JUSCITE_PIP_INDEX_URL: 'https://override.example/simple' });
  check('U4-trusted-host-args', '覆盖源带 --trusted-host（自签/内网源可用）',
    JSON.stringify(dc.pipIndexArgs(trustedArgs[0])) === JSON.stringify(['-i', 'https://override.example/simple', '--trusted-host', 'override.example']),
    JSON.stringify(dc.pipIndexArgs(trustedArgs[0])));
  {
    const reqDir = join(root, 'u5');
    mkdirSync(reqDir, { recursive: true });
    const reqPath = join(reqDir, 'requirements.txt');
    writeFileSync(reqPath, [
      'Flask==3.0.0',
      '# paddle 3.x 大版本锁定注释行',
      'paddlepaddle>=3.0.0,<4.0.0',
      'python-docx>=1.1.0,<2.0.0',
      'paddleocr>=3.0.0,<4.0.0',
      '',
    ].join('\n'), 'utf8');
    const split = dc.splitRequirements(reqPath, reqDir);
    const coreText = readFileSync(split.corePath, 'utf8');
    const heavyText = readFileSync(split.heavyPath, 'utf8');
    check('U5-split-core', '拆分：core 半含 Flask/python-docx、不含 paddle 与注释行',
      coreText.includes('Flask==3.0.0') && coreText.includes('python-docx') && !coreText.includes('paddle') && !coreText.includes('#'),
      JSON.stringify(coreText.split(/\r?\n/)));
    check('U5-split-heavy', '拆分：heavy 半恰含 paddlepaddle+paddleocr 两行',
      split.heavyCount === 2 && heavyText.includes('paddlepaddle') && heavyText.includes('paddleocr'),
      JSON.stringify(heavyText.split(/\r?\n/)));
  }

  // ---- C1/: offline-first convergence -------------------------------------
  {
    const dir = join(root, 'c1');
    const webRoot = synthWebRoot(dir);
    writeRequirements(webRoot, ['six==1.17.0']);
    stageWheels(webRoot);
    killNetwork();
    const svc = await newService(dir, webRoot);
    const res = await pollEnvironment(svc);
    check('C1-offline-ok', '断网 + 预置 wheel → environment ok=true', res.ok === true,
      `waitedMs=${res.waitedMs} reason=${res.reason ?? '-'}`);
    const marker = join(dir, 'data', 'data-compliance', 'python-venv', '.juscite-core-deps-installed');
    check('C1-core-marker', 'core marker 落盘', existsSync(marker));
    let sixOk = false;
    try {
      const venvPy = join(dir, 'data', 'data-compliance', 'python-venv', process.platform === 'win32' ? 'Scripts' : 'bin', process.platform === 'win32' ? 'python.exe' : 'python');
      execFileSync(venvPy, ['-c', 'import six; print(six.__version__)'], { timeout: 20_000, stdio: 'pipe' });
      sixOk = true;
    } catch { sixOk = false; }
    check('C1-six-importable', 'venv 内可 import six（wheel 真装上了）', sixOk);
    const log = envLogOf(join(dir, 'data'));
    check('C1-offline-first-attempt', '安装日志首个尝试 = 离线 wheel 包（offline-first 序）',
      log.includes('pip attempt: 离线 wheel 包'), log.split(/\r?\n/).filter((l) => l.includes('pip attempt')).slice(0, 2).join(' | '));
  }

  // ---- C2/: online chain honors the user's own pip configuration ----------
  {
    const dir = join(root, 'c2');
    const webRoot = synthWebRoot(dir);
    writeRequirements(webRoot, ['six==1.17.0']);
    const pipConf = join(dir, 'pip.conf');
    writeFileSync(pipConf, '[global]\nindex-url = https://mirrors.aliyun.com/pypi/simple\n', 'utf8');
    restoreNetworkDefaults();
    process.env.PIP_CONFIG_FILE = pipConf;
    process.env.HTTPS_PROXY = 'http://127.0.0.1:10808';
    process.env.HTTP_PROXY = 'http://127.0.0.1:10808';
    const svc = await newService(dir, webRoot);
    const res = await pollEnvironment(svc);
    check('C2-online-ok', '在线链（用户 pip 配置=aliyun 镜像）收敛 ok=true', res.ok === true,
      `waitedMs=${res.waitedMs} reason=${(res.reason ?? '-').slice(0, 120)}`);
    const log = envLogOf(join(dir, 'data'));
    check('C2-config-attempted', '安装日志出现「pip 自身配置」尝试位', log.includes('pip 自身配置'));
  }

  // ---- C3/: honest named failure ------------------------------------------
  {
    const dir = join(root, 'c3');
    const webRoot = synthWebRoot(dir);
    writeRequirements(webRoot, ['juscite-probe-nonexistent-package==9.9.9']);
    killNetwork();
    process.env.JUSCITE_PIP_INDEX_URL = DEAD_INDEX;
    const svc = await newService(dir, webRoot);
    const res = await pollEnvironment(svc, { timeoutMs: 180_000 });
    const reason = res.reason ?? '';
    check('C3a-fail-named', '全源失败 → environment 给出失败原因（不静默、不挂起）',
      res.ok === false && reason.length > 0, `waitedMs=${res.waitedMs} reason=${reason.slice(0, 160)}`);
    check('C3b-fail-banner-parity', '失败文案含「已依次尝试/均未成功/JUSCITE_PIP_INDEX_URL」（0.2.0 横幅语义对齐）',
      reason.includes('已依次尝试') && reason.includes('均未成功') && reason.includes('JUSCITE_PIP_INDEX_URL'),
      reason.slice(0, 200));
    delete process.env.JUSCITE_PIP_INDEX_URL;
  }

  // ---- C4/: heavy split — page usable without paddle ----------------------
  {
    const dir = join(root, 'c4');
    const webRoot = synthWebRoot(dir);
    writeRequirements(webRoot, ['six==1.17.0', 'paddlepaddle>=3.0.0,<4.0.0', 'paddleocr>=3.0.0,<4.0.0']);
    stageWheels(webRoot);
    killNetwork();
    process.env.JUSCITE_PIP_HEAVY_BUDGET_MS = '4000';
    const svc = await newService(dir, webRoot);
    const res = await pollEnvironment(svc, { timeoutMs: 300_000 });
    check('C4a-core-ok-despite-heavy', '重型包在场时 core 先收敛：ok=true（页面可用）', res.ok === true,
      `waitedMs=${res.waitedMs}`);
    const venvDir = join(dir, 'data', 'data-compliance', 'python-venv');
    check('C4b-core-marker', 'core marker 在', existsSync(join(venvDir, '.juscite-core-deps-installed')));
    check('C4c-heavy-marker-absent', '断网下 heavy marker 不在（best-effort 未装 paddle）',
      !existsSync(join(venvDir, '.juscite-heavy-deps-installed')));
    const log = envLogOf(join(dir, 'data'));
    if (!log.includes('heavy(best-effort) install FAILED')) {
      // heavy 是后台 best-effort：core ok 后才异步跑，等它的具名结论（90s 上限）
      const t0 = Date.now();
      while (Date.now() - t0 < 90_000) {
        const again = envLogOf(join(dir, 'data'));
        if (again.includes('heavy(best-effort) install FAILED')) break;
        await sleep(1000);
      }
    }
    const logFinal = envLogOf(join(dir, 'data'));
    check('C4d-heavy-named-degradation', 'heavy 失败具名落日志（OCR 兜底降级，不静默）',
      logFinal.includes('heavy(best-effort) install FAILED'),
      logFinal.split(/\r?\n/).filter((l) => l.includes('heavy')).slice(-2).join(' | ').slice(0, 220));
    delete process.env.JUSCITE_PIP_HEAVY_BUDGET_MS;
  }
} catch (err) {
  console.error('[fatal]', err?.stack ?? String(err));
  check('fatal', 'probe crashed', false, String(err?.message ?? err));
} finally {
  for (const key of Object.keys(prevEnv)) {
    process.env[key] = prevEnv[key];
  }
  try { rmSync(root, { recursive: true, force: true }); } catch { /* temp disposable */ }
}
process.exit(finish('probe-b0r6-pip-chain'));
