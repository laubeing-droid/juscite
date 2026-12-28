#!/usr/bin/env node
/**
 * probe-59-sidebar-label-fence — PIT #59（RV-12）票面验收：sidebar.pages 的
 * 函数 label 不得在 Sidebar 自身 render 中无围栏执行。
 *
 * 票面判定（复现锚）：
 *   ①slot 声明显式允许 label:string|()=>string；Sidebar.tsx 直接执行
 *     entry.decl.label()，该执行不在 SlotOutlet 的 SlotErrorBoundary 子树里；
 *   ②合成 label 抛错 → 异常中断 Sidebar render，最近通用围栏=App.tsx 包住
 *     整个 AppShell 的 AppErrorBoundary（整壳降级）；
 *   ③处置=求值处捕获 + 稳定 fallback（宿主自有 decl.id），只降级该导航行。
 *
 * 被测面：真 Sidebar 组件 + 真 SlotRegistry（合成登记，零 electron/零配额）+
 * renderToStaticMarkup（SSR 无错误边界，无围栏时 label 抛错即整树中断，
 * 与票面缺陷同形态）；vitest 验收件
 * shell-source/src/renderer/src/components/chat/Sidebar.plugin-label-guard.test.ts：
 *   - defect shape：无围栏原表达式隔离复现即抛（票面「原表达式复现」锚）；
 *   - throwing label → 渲染不中断、该行降级为 decl.id、正常插件行与宿主行照常；
 *   - 无 label 条目回落 decl.id（原行为不变）。
 *
 * 运行：node probes/probe-59-sidebar-label-fence.mjs（全绿 exit 0；破线 exit 1）
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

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
const SHELL = join(REPO_ROOT, 'shell-source');
const VITEST = join(SHELL, 'node_modules', 'vitest', 'vitest.mjs');
const TEST_FILE = 'src/renderer/src/components/chat/Sidebar.plugin-label-guard.test.ts';

if (!existsSync(VITEST)) {
  console.error('FAIL: shell-source vitest missing');
  process.exit(1);
}

console.log('== vitest run: Sidebar.plugin-label-guard.test.ts（真 Sidebar + 真 SlotRegistry + SSR） ==');
const run = spawnSync(process.execPath, [VITEST, 'run', TEST_FILE, '--reporter=verbose'], {
  cwd: SHELL, encoding: 'utf8', timeout: 300_000
});
const out = `${run.stdout ?? ''}${run.stderr ?? ''}`;
const plain = out.replace(/\x1b\[[0-9;]*m/g, ''); // 剥 ANSI 再对账
console.log(out.trim().slice(-2600));

const testsTotal = Number((plain.match(/Tests\s+(\d+)\s+passed/) || [])[1]);

check('vitest/exit0', 'vitest 验收件 exit 0（3/3：defect-shape 锚+throwing-label 围栏+无 label 回落）', run.status === 0, `exit=${run.status}`);
check('vitest/tests', '3 checks 全过（票面「应只有该导航项失败，宿主侧栏与聊天继续工作」机检）', testsTotal === 3, `Tests passed=${testsTotal}`);
check('fix/pin', 'Sidebar.tsx 围栏源码面钉在（try/catch + decl.id fallback 注记）', (() => {
  const src = readFileSync(join(SHELL, 'src', 'renderer', 'src', 'components', 'chat', 'Sidebar.tsx'), 'utf8');
  return src.includes('label = entry.decl.id') && /try \{\s*label = typeof entry\.decl\.label === 'function'/.test(src) && /catch \{\s*label = entry\.decl\.id/.test(src);
})(), '源码含 #59 注记 + fallback + try 求值序');

process.exit(finish('probe-59-sidebar-label-fence'));
