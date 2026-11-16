#!/usr/bin/env node
/**
 * probe-b9-verify — B9 交付完整性回归守卫（ROADMAP B9 行）。
 *
 * 守卫对象：tools/verify.ps1 -TestRun 全绿。B9 施工（2026-11-16）修复的缺陷链：
 *   ① 哈希基线失真——integrity-hashes.txt 停在 2026-11-14（B1.5 修复重打前），
 *     verify 报 hash mismatch（工单口径 8/99，实查时 12/99）；已按 B9 行
 *     "哈希基线重建（含 G1 资源树变更重生成）" 以 -RegenerateHashes 重建（100 文件）。
 *   ② asar header↔unpacked 账实漂移——fix11 轻量重打（2026-11-15 17:40）在
 *     rmSync lite-app.asar 处 EBUSY 中断，app-dir/resources/app.asar 头部
 *     integrity 哈希停留在中间态，与盘上 2 个 unpacked 文件
 *     （delegate/types.js、server/http-server.js）不一致；已自 asar-src 同源
 *     重打补完（内容零变化：重打前实证 asar 内部 18133 文件字节==staging、
 *     重打后 header↔unpacked 一致性 4128/4128 OK，体积 171,467,378B 基线带内）。
 *   ③ 分发产物锚点失真——verify.ps1 $expectedArtifacts 硬编码哈希早于
 *     2026-11-15 16:11/16:15 重打包（bug-hunt E-3：盘上产物=装机实测真相、
 *     漂移已停止）；已按实测真相重锚（VERIFICATION.md r2 同步为记账侧挂账）。
 *
 * 本探针（全绿 = 缺陷不在）：node 子进程调 PowerShell 执行
 *   powershell -NoProfile -ExecutionPolicy Bypass -File tools/verify.ps1 -TestRun
 * 断言：子进程退出码 0、stdout 零 [FAIL]、含完整性哈希核验行与 ALL CHECKS PASSED。
 * 环境口径：本机无 pwsh（PowerShell 7）时自动回退 powershell.exe（5.1；
 * verify.ps1 自身按 PS 5.1 + UTF-8 BOM 维护）。-TestRun 不含端口监听面，
 * 无端口冲突形态；GUI 启动面冲突（已有 Juscite.exe 存活会污染进程数断言
 * 且被 verify 的 finally 误杀）按 3 秒等待重查一次，仍在则按环境冲突 FAIL。
 */
import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const VERIFY_PS1 = join(ROOT, 'tools', 'verify.ps1');
const TIMEOUT_MS = 10 * 60 * 1000; // -TestRun 含 521MB zip 解压 + 15s 启动观察，放宽到 10min

function whichPwsh() {
  return new Promise((resolve) => {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    execFile(cmd, ['pwsh'], (err, stdout) => {
      if (!err && stdout.trim()) resolve(stdout.trim().split(/\r?\n/)[0]);
      else resolve(null);
    });
  });
}

function jusciteRunning() {
  return new Promise((resolve) => {
    execFile('tasklist', ['/FI', 'IMAGENAME eq Juscite.exe', '/NH'], (err, stdout) => {
      if (err) return resolve(false); // 查询失败不阻塞，交给 verify 自身兜底
      resolve(/Juscite\.exe/i.test(String(stdout)));
    });
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ps = await whichPwsh();
const shell = ps ?? 'powershell.exe';
console.log(`shell: ${shell}${ps ? '' : ' (pwsh 不在位，回退 powershell.exe 5.1)'}`);

if (!existsSync(VERIFY_PS1)) {
  console.error(`PROBE FAIL [B9]: tools/verify.ps1 不存在 ${VERIFY_PS1}`);
  process.exit(1);
}

// GUI 启动面冲突守卫：已有 Juscite.exe 存活 → 等 3 秒重查一次 → 仍在则环境冲突退出
for (let attempt = 1; attempt <= 2; attempt++) {
  if (!(await jusciteRunning())) break;
  if (attempt === 1) {
    console.log('Juscite.exe 已有实例存活，等 3 秒重查（环境冲突重试 1/1）...');
    await sleep(3000);
  } else {
    console.error('PROBE FAIL [B9]: 存活 Juscite.exe 实例未退出——-TestRun 会误杀该实例且污染进程数断言（环境冲突，非应用缺陷）。请先关闭 Juscite 后复跑。');
    process.exit(1);
  }
}

console.log(`spawn: ${shell} -NoProfile -ExecutionPolicy Bypass -File tools/verify.ps1 -TestRun`);
const child = spawn(shell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', VERIFY_PS1, '-TestRun'], {
  cwd: ROOT,
  windowsHide: true,
});
let stdout = '';
let stderr = '';
child.stdout.on('data', (d) => { stdout += d; });
child.stderr.on('data', (d) => { stderr += d; });

const killTimer = setTimeout(() => {
  console.error('PROBE FAIL [B9]: verify.ps1 -TestRun 超时（10min）——杀子进程');
  child.kill('SIGKILL');
}, TIMEOUT_MS);

const code = await new Promise((resolve) => child.on('close', (c, signal) => resolve(signal && c === null ? -1 : c)));
clearTimeout(killTimer);

const lines = stdout.split(/\r?\n/);
const failLines = lines.filter((l) => l.includes('[FAIL]'));
const hasHashPass = lines.some((l) => l.startsWith('[PASS] integrity hashes verified:'));
const hasAllPass = lines.some((l) => l.includes('[PASS] ALL CHECKS PASSED'));

console.log(`exit code: ${code}`);
console.log(`[FAIL] lines: ${failLines.length}`);
console.log(`integrity hashes verified line: ${hasHashPass ? 'present' : 'MISSING'}`);
console.log(`ALL CHECKS PASSED line: ${hasAllPass ? 'present' : 'MISSING'}`);
for (const l of lines.slice(-8)) console.log(`  | ${l}`);
if (stderr.trim()) console.log(`stderr tail: ${stderr.trim().split(/\r?\n/).slice(-4).join(' / ')}`);

if (code !== 0 || failLines.length > 0 || !hasHashPass || !hasAllPass) {
  console.error(`REGRESS [B9]: tools/verify.ps1 -TestRun 未全绿（exit=${code}, FAIL=${failLines.length}, hashPass=${hasHashPass}, allPass=${hasAllPass}）——交付完整性回归`);
  process.exit(1);
}
console.log('REGRESS-GUARD PASS [B9]: verify.ps1 -TestRun 全绿（哈希基线核验通过 + 分发产物锚点相符 + 隔离启动收敛 + userData 标记在位）——交付完整性缺陷不在');
process.exit(0);
