#!/usr/bin/env node
/**
 * probe-regress-tools - 工具白名单映射（SPEC §5/§6；防复发回归，必须跑绿）。
 *
 * 修复档案（improvement-log 2026-11-15 评审 #2）：
 *   每请求 tools 全关映射（tool.ids() 枚举）+ 枚举失败回退静态全关映射。
 * B3 翻转（2026-11-15，audit named-caliber-1.md §B1 ②-3/③）：
 *   放行表从「pkulaw-/yuandian/qcc-legal- 前缀正则猜测」改为具名放行清单
 *   （11 法律工具名 + juscite-gui 工具名；server/tool-allowlist.ts）——
 *   前缀 id（pkulaw-* 类）现在恒 false；具名法律工具（裸名/带服务器前缀）放行。
 * 进程内：真 OpenCodeDelegate + 假内核客户端，检查首发 prompt_async 的 tools 实参。
 * （BH-06 steer 透传守卫在 probe-bug-bh06；诊断端点守卫在 probe-b3-mcp。）
 */
import { makeRig, sleep, makeChecks } from './rig.mjs';

const { check, finish } = makeChecks();

// ---- A: enumerated map with the legal whitelist ----
{
  const rig = await makeRig();
  try {
    rig.turns.startTurn(rig.thread.id, { prompt: 't' });
    await sleep(200);
    const call = rig.calls.promptAsync[0];
    check('tools-1', '首发 prompt_async 携带 tools 映射', call && call.tools !== undefined, `hasTools=${call.tools !== undefined}`);
    const t = call?.tools ?? {};
    check('tools-2', '危险/通用工具全关（deny-by-default）',
      t.bash === false && t.edit === false && t.write === false && t.read === false && t.grep === false &&
      t.webfetch === false && t.websearch === false && t.task === false,
      JSON.stringify(t));
    check('tools-3', '具名放行清单：法律工具名（裸名）+ juscite-gui 前缀名放行，前缀猜测通道恒拒',
      t['load_skill'] === true && t['compress_context'] === true && t['juscite-gui_create_goal'] === true && t['pkulaw-search'] === false, '');
    check('tools-4', '映射覆盖枚举出的全部工具 id（无漏网 undefined）',
      Object.keys(t).length === 12, `keys=${Object.keys(t).length}`);
  } finally {
    rig.done();
  }
}

// ---- B: toolIds() failure -> static all-off fallback ----
{
  const rig = await makeRig();
  try {
    rig.client.toolIds = async () => { throw new Error('enumerate failed'); };
    rig.turns.startTurn(rig.thread.id, { prompt: 't' });
    await sleep(200);
    const t = rig.calls.promptAsync[0]?.tools ?? {};
    const fallback = ['bash', 'edit', 'write', 'apply_patch', 'task', 'webfetch', 'websearch'];
    check('tools-5', '枚举失败回退静态全关映射（config 层静态拒仍在）',
      fallback.every((k) => t[k] === false) && Object.keys(t).length === fallback.length, JSON.stringify(t));
  } finally {
    rig.done();
  }
}
process.exit(finish('probe-regress-tools'));
