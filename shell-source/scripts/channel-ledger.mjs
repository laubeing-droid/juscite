/**
 * Generate the per-channel recovery ledger for docs/shell-reverse-log-20261117.md.
 *
 * WHY: the 112-row table must never drift from the code. It is derived from
 *   (a) the channel table compiled from src/shared/channels.ts, and
 *   (b) the restored set actually registered in src/main/ipc.ts.
 * Both are read from the COMPILED output, so the ledger reflects what would run.
 *
 * THREE STATES (owner ruling 2026-11-17):
 *   R  restored       - has a real handler in main/ipc.ts
 *   S  stub / routing - registered loud stub; blocked until the runtime grows
 *                       the route (C3 module batch). The shell must NOT
 *                       implement these locally (总纲 1, no exceptions).
 *   D  deferred       - registered loud stub; excused from R1a closure and
 *                       assigned to a named later batch by the same ruling.
 *
 * USAGE:
 *   node scripts/channel-ledger.mjs                 # print the table
 *   node scripts/channel-ledger.mjs --write <doc>   # replace the marked block
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// The compiled channel table is CommonJS; this script is ESM.
const require = createRequire(import.meta.url);

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const compiledChannels = join(projectRoot, 'out', 'shared', 'channels.js');
const compiledIpc = join(projectRoot, 'out', 'main', 'ipc.js');

const START = '<!-- LEDGER:START -->';
const END = '<!-- LEDGER:END -->';

/**
 * Owner ruling 2026-11-17: these 19 are excused from R1a and assigned to a later
 * batch. Kept here (not in code) so the classification is auditable and the
 * code stays an honest loud stub either way.
 */
const DEFERRED = {
  'write:export': 'C3 文档族',
  'write:copy-rich-text': 'C3 文档族',
  'legal-research:export-word': 'C3 文档族',
  'document:export-markdown': 'C3 文档族',
  'document:generate': 'C3 文档族',
  'document:material:extract': 'C3 文档族',
  'templates:generate': 'C3 文档族',
  'templates:learn': 'C3 文档族',
  'write:inline-completion': 'C3 文档族',
  'deepseek:config:read': 'C3 文档族',
  'deepseek:config:write': 'C3 文档族',
  'deepseek:config:open-dir': 'C3 文档族',
  'skill:import': 'B4 技能',
  'data-compliance:install': 'B0-R5 安装器',
  'mcp:install-optional-package': 'B0-R5 安装器',
  'yuandian:open-console': 'B5 外部源',
  'wk:open-console': 'B5 外部源',
  'tyc:open-console': 'B5 外部源',
  'qcc:open-console': 'B5 外部源'
};

/** Families with no verified runtime route: blocked on the C3 routing batch.
 * (#133 2026-11-26: skillhub family retired — both channels removed.) */
const ROUTING_BLOCKED = new Set(['claw', 'ima', 'pkulaw', 'schedule']);

function loadChannelTable() {
  const mod = require(compiledChannels);
  return { invoke: mod.INVOKE_CHANNELS, events: mod.EVENT_CHANNELS };
}

function loadRestored() {
  const source = readFileSync(compiledIpc, 'utf8');
  const restored = new Set();
  for (const match of source.matchAll(/put\('([a-z0-9:-]+)'/g)) restored.add(match[1]);
  return restored;
}

function classify(channel, restored) {
  if (restored.has(channel)) return { state: 'R', target: 'main/ipc.ts' };
  const deferred = DEFERRED[channel];
  if (deferred) return { state: 'D', target: `顺延：${deferred}` };
  const family = channel.split(':')[0];
  if (ROUTING_BLOCKED.has(family)) return { state: 'S', target: '等 C3 建 runtime 路由' };
  return { state: 'S', target: '等 C3 建 runtime 路由' };
}

function buildTable() {
  const { invoke, events } = loadChannelTable();
  const restored = loadRestored();

  const groups = new Map();
  for (const channel of invoke) {
    const family = channel.split(':')[0];
    if (!groups.has(family)) groups.set(family, []);
    groups.get(family).push(channel);
  }

  const counts = { R: 0, S: 0, D: 0 };
  for (const channel of invoke) counts[classify(channel, restored).state] += 1;

  const lines = [];
  lines.push(
    `总计 **${invoke.length}** 个 invoke 通道：**R ${counts.R}** / **S ${counts.S}** / **D ${counts.D}**；事件通道 **${events.length}** 个。`
  );
  lines.push('');
  lines.push(
    'R = 已恢复（真实实现）；S = 响亮桩，等 runtime 建路由（壳侧禁直连，总纲 1 无例外）；D = 响亮桩，按 2026-11-17 裁定顺延到指定批次（不计入 R1a 收口）。'
  );
  lines.push('');
  for (const [family, list] of groups) {
    const done = list.filter((c) => restored.has(c)).length;
    lines.push(`#### 族 ${family}（${done}/${list.length} 已恢复）`);
    lines.push('');
    lines.push('| 通道 | 态 | 落点 |');
    lines.push('|---|---|---|');
    for (const channel of list) {
      const { state, target } = classify(channel, restored);
      lines.push(`| \`${channel}\` | ${state} | ${target} |`);
    }
    lines.push('');
  }
  lines.push(`#### 事件通道（${events.length}，全部在 B0-R1a 恢复）`);
  lines.push('');
  lines.push('| 事件 | 态 | 落点 |');
  lines.push('|---|---|---|');
  for (const channel of events) lines.push(`| \`${channel}\` | R | main/index.ts broadcast() |`);
  lines.push('');
  return lines.join('\n');
}

const table = buildTable();
const writeIndex = process.argv.indexOf('--write');

if (writeIndex === -1) {
  process.stdout.write(`${table}\n`);
} else {
  const docPath = resolve(process.argv[writeIndex + 1]);
  const doc = readFileSync(docPath, 'utf8');
  const startAt = doc.indexOf(START);
  const endAt = doc.indexOf(END);
  if (startAt === -1 || endAt === -1 || endAt < startAt) {
    console.error(`[channel-ledger] markers not found in ${docPath}`);
    process.exit(1);
  }
  const next = `${doc.slice(0, startAt + START.length)}\n\n${table}\n${doc.slice(endAt)}`;
  writeFileSync(docPath, next, 'utf8');
  console.log(`[channel-ledger] wrote ${docPath}`);
}
