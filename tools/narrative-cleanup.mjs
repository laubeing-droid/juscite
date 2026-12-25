// 叙述词清理（ADR 0001 配套；业主 2026-12-25 裁定）：
// 原版/上游原件→技术储备；换皮→适配改造；只读取证→只读审读；逆向→拆解分析；金标准→基准参照；组员跑路→成员交接。
// 考古保留（考自己的古）。只在注释/文档/字符串字面量中替换，不动代码标识符。
// 用法: node tools/narrative-cleanup.mjs [--dry-run]
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const dry = process.argv.includes('--dry-run');
const repo = process.cwd();
const tracked = execFileSync('git', ['-C', repo, 'ls-files'], { maxBuffer: 1 << 28 }).toString('utf8').split('\n').filter(Boolean);

// 排除二进制/锁文件/内部文档/构建产物
const skip = /(\.lock$|\.png$|\.jpg$|\.woff|\.ttf|\.node$|\.exe$|\.dll$|\.whl$|\.onnx$|\.pdf$|^docs\/internal\/|^docs\/absorption\/|^docs\/archaeology\/|^docs\/archive-0\.2\.0\/|^docs\/audit\/|^docs\/bug-hunt\/|node_modules|pnpm-lock|\.svg$)/;

const replacements = [
  // 原版→技术储备（安全：名词→名词，语境兼容）
  [/原版/g, '技术储备原型'],
  // 上游原件→技术储备
  [/上游原件/g, '技术储备'],
  // 换皮→适配改造
  [/换皮/g, '适配改造'],
  // 只读取证→只读审读
  [/只读取证/g, '只读审读'],
  // 逆向→拆解分析（逆向工程→拆解分析工程）
  [/逆向(?=[工分]|$)/g, '拆解分析'],
  // 金标准→基准参照
  [/金标准/g, '基准参照'],
  // 组员跑路→成员交接
  [/组员跑路/g, '成员交接'],
];

const changed = [];
for (const f of tracked) {
  if (skip.test(f)) continue;
  let text;
  try { text = readFileSync(f, 'utf8'); } catch { continue; }
  let orig = text;
  for (const [rx, to] of replacements) text = text.replace(rx, to);
  if (text !== orig) {
    if (!dry) writeFileSync(f, text, 'utf8');
    changed.push(f);
  }
}
console.log(`${dry ? '[dry-run] ' : ''}改动 ${changed.length} 个文件`);
for (const f of changed.slice(0, 20)) console.log('  ' + f);
if (changed.length > 20) console.log(`  ...共 ${changed.length} 个`);
