// 编排层门禁五件套 runner（2026-11-24，大排期施工工作流用）：五项任一失败 exit 1。
// 默认 b9 走 skip 档；GATES_FULL=1 时 unset 跳过档跑全量交付面（收尾轮/终局用）。
import { spawnSync } from 'node:child_process';

const NODE = process.execPath;
const full = process.env.GATES_FULL === '1';
if (!full) process.env.JUSCITE_B9_DELIVERY = 'skip';
else delete process.env.JUSCITE_B9_DELIVERY;

const steps = [
  ['runtime-tsc', 'runtime', [NODE, './node_modules/typescript/bin/tsc', '--noEmit', '-p', 'tsconfig.json']],
  ['shell-source-tsc', 'shell-source', [NODE, './node_modules/typescript/bin/tsc', '--noEmit', '-p', 'tsconfig.json']],
  ['b9-consistency', '.', [NODE, 'probes/probe-b9-consistency.mjs']],
  ['host-route-table', '.', [NODE, 'probes/probe-host-route-table.mjs']],
  ['b2-a4-threadops', '.', [NODE, 'probes/probe-b2-a4-threadops.mjs']],
];

function formatFailureOutput(stdout, stderr) {
  const combined = [stdout, stderr].filter(Boolean).join('\n');
  const failLines = combined.split(/\r?\n/).filter((l) => /\b(FAIL|ERROR|AssertionError|TypeError|ReferenceError)\b/.test(l)).slice(0, 40);
  const tail = combined.slice(-1500);
  return failLines.length ? `--- failed lines ---\n${failLines.join('\n')}\n--- tail ---\n${tail}` : tail;
}

let fail = 0;
for (const [name, cwd, cmd] of steps) {
  const t0 = Date.now();
  const r = spawnSync(cmd[0], cmd.slice(1), { cwd, encoding: 'utf8', timeout: 900000, env: process.env });
  const ok = r.status === 0;
  if (!ok) fail += 1;
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name} (${Math.round((Date.now() - t0) / 1000)}s)${ok ? '' : '\n' + formatFailureOutput(r.stdout, r.stderr)}`);
}
console.log(fail === 0 ? `GATES-FIVE ALL PASS${full ? ' (FULL)' : ' (b9=skip)'}` : `GATES-FIVE ${fail} FAILED`);
process.exit(fail === 0 ? 0 : 1);
