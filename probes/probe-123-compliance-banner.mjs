#!/usr/bin/env node
/**
 * probe-123-compliance-banner — #123 任务3：材料脱敏/合规审查两页空错误横幅
 * 修复落地门（业主 2026-11-25 实测：错误横幅只剩感叹号图标空文案）。
 *
 * 被测件：
 *   - shell-source/src/shared/ds-gui-api.ts shapeDataComplianceStatus /
 *     describeDataComplianceUnreachable（信封整形+通道异常分级纯函数）；
 *   - shell-source/src/main/ipc.ts data-compliance:status（裸 proxy → 整形 handler）；
 *   - shell-source/src/renderer/src/components/data-compliance/DataCompliancePanel.tsx
 *     （ensureServer 兜底 + 横幅 render 兜底；两页共用同一状态机）。
 *
 * 断言：
 *   W 静态段（HEAD 源码读）：
 *     1. data-compliance:status 不再裸 proxy（'proxy(…environment)' 零命中），
 *        经 shapeDataComplianceStatus 整形 + 不可达 catch 具名；
 *     2. shared 两纯函数在位（整形+分级，含 503/404 分级文案）；
 *     3. renderer ensureServer 失败分支具名兜底（禁 status.message 直设空文案）
 *        + 横幅 render 兜底非空（`notice.text ||` belt）；
 *     4. ensureServer 空 message 兜底文案在案（'未返回具体原因'）。
 *   V vitest 段（壳套件单文件实跑，hermes node）：
 *     5. DataCompliancePanel.test.ts #123 describe 全绿（错误态必含非空文案
 *        七用例；vitest 退出码绑定断言）。
 *
 * 口径：静态 grep + vitest 单文件，零 runtime spawn、零模型额度。
 * 用法：node probes/probe-123-compliance-banner.mjs（全绿 exit 0；破线 exit 1）
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { makeChecks, ensureAbiCompatibleNode } from './rig.mjs';

ensureAbiCompatibleNode();

const { check, finish } = makeChecks();
const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const SHELL = join(REPO_ROOT, 'shell-source');
const read = (p) => readFileSync(p, 'utf8');

// ---------------------------------------------------------------------------
// W 静态段
// ---------------------------------------------------------------------------
console.log('== W) static (HEAD source reads) ==');
{
  const ipc = read(join(SHELL, 'src', 'main', 'ipc.ts'));
  check('W/status-not-bare-proxy', 'data-compliance:status 不再裸 proxy 转发 environment（空横幅根因退役）',
    !ipc.includes("put('data-compliance:status', proxy('GET', '/data-compliance/environment'))"));
  check('W/status-shapes-envelope', 'status handler 经 shapeDataComplianceStatus 整形 + 不可达具名',
    ipc.includes('shapeDataComplianceStatus(res)') && ipc.includes('describeDataComplianceUnreachable(raw)'));
  check('W/ipc-comment', '整形注记在案（#123 空错误横幅修复）', ipc.includes('#123 空错误横幅修复'));

  const shared = read(join(SHELL, 'src', 'shared', 'ds-gui-api.ts'));
  check('W/shared-shaper', 'shared 纯函数 shapeDataComplianceStatus 在案', shared.includes('export function shapeDataComplianceStatus'));
  check('W/shared-unreachable', 'shared 纯函数 describeDataComplianceUnreachable 在案', shared.includes('export function describeDataComplianceUnreachable'));
  check('W/shared-graded-text', '503/404 分级具名文案在案（未初始化/未装配）',
    shared.includes('脱敏引擎环境未初始化') && shared.includes('脱敏引擎后台未装配') && shared.includes('脱敏引擎后台不可达'));

  const panel = read(join(SHELL, 'src', 'renderer', 'src', 'components', 'data-compliance', 'DataCompliancePanel.tsx'));
  check('W/renderer-belt-render', '横幅 render 兜底非空（notice.text || belt，禁只剩图标空横幅）',
    panel.includes("{notice.text || '操作失败，未返回具体原因。'}"));
  check('W/renderer-belt-setnotice', 'ensureServer 失败分支禁 status.message 空文案直设',
    panel.includes("status.message || '脱敏引擎环境异常（未返回具体原因）。'"));
  check('W/renderer-belt-catch', 'ensureServer catch 经分级函数（禁裸英文堆栈直出）',
    panel.includes('describeDataComplianceUnreachable(raw)'));

  const test = read(join(SHELL, 'src', 'renderer', 'src', 'components', 'data-compliance', 'DataCompliancePanel.test.ts'));
  check('W/vitest-invariant', 'vitest #123 不变式 describe 在案（错误态必含非空文案）',
    test.includes('data compliance error banner never renders empty (#123)'));
}

// ---------------------------------------------------------------------------
// V vitest 段（壳套件单文件实跑）
// ---------------------------------------------------------------------------
console.log('== V) shell vitest single file ==');
{
  const vitest = join(SHELL, 'node_modules', 'vitest', 'vitest.mjs');
  check('V/vitest-present', 'shell vitest 在位（node_modules/vitest/vitest.mjs）', existsSync(vitest));
  if (existsSync(vitest)) {
    const r = spawnSync(process.execPath, [vitest, 'run', 'src/renderer/src/components/data-compliance/DataCompliancePanel.test.ts'], {
      cwd: SHELL, encoding: 'utf8', timeout: 300_000, env: process.env
    });
    const out = `${r.stdout ?? ''}\n${r.stderr ?? ''}`.replace(/\x1b\[[0-9;]*m/g, '');
    const passed = r.status === 0 && /Tests\s+\d+ passed/.test(out);
    check('V/vitest-green', 'DataCompliancePanel.test.ts 全绿（含 #123 七用例）', passed, out.slice(-600));
  }
}

finish('probe-123-compliance-banner');
