// 叙述词清理（ADR 0001 配套；业主 2026-12-25 裁定）：
// 原版/上游原件→技术储备；换皮→适配改造；只读取证→只读审读；逆向→拆解分析；金标准→基准参照；组员跑路→成员交接。
// 考古保留（考自己的古）。只在注释/文档/字符串字面量中替换，不动代码标识符。
// 用法: node tools/narrative-cleanup.mjs [--dry-run]
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const dry = process.argv.includes('--dry-run');
const repo = process.cwd();
// 非 ASCII 路径必须关掉 quotepath 并用 -z：否则 git 返回 C 转义引号路径，readFileSync 找不到文件，
// 2026-12-26 前曾因此静默漏掉 725 个中文路径受管文件（禁词升级拦截前必须清干净）。
const tracked = execFileSync('git', ['-C', repo, '-c', 'core.quotepath=false', 'ls-files', '-z'], { maxBuffer: 1 << 28 }).toString('utf8').split('\0').filter(Boolean);

// 排除二进制/锁文件/内部文档/构建产物；四份闸规则文件自身是尺子不是灰尘（与 publish-rules.json exemptContent 同口径）
const skip = /(\.lock$|\.png$|\.jpg$|\.woff|\.ttf|\.node$|\.exe$|\.dll$|\.whl$|\.onnx$|\.pdf$|^docs\/internal\/|^docs\/absorption\/|^docs\/archaeology\/|^docs\/archive-0\.2\.0\/|^docs\/audit\/|^docs\/bug-hunt\/|node_modules|pnpm-lock|\.svg$|^tools\/(narrative-cleanup\.mjs|publish-guard\.mjs|publish-rules\.json|scrub-words\.json)$)/;

// A legal amount followed by 标准 is a different word boundary. Keep the
// replacement and publication checks on the same rule.
const wordRules = JSON.parse(readFileSync(new URL('./scrub-words.json', import.meta.url), 'utf8'))
  .rules;
function narrativeRule(id) {
  const rule = wordRules.find(row => row.id === id);
  return [new RegExp(rule.re, 'g'), rule.to];
}
const replacements = [
  // 原版→技术储备（安全：名词→名词，语境兼容）
  narrativeRule('yuanban'),
  // 上游原件→技术储备
  [/上游原件/g, '技术储备'],
  // 换皮→适配改造
  [/换皮/g, '适配改造'],
  // 只读取证→只读审读
  [/只读取证/g, '只读审读'],
  // 逆向分析→拆解分析（先整体替换，避免逐词替换产出「拆解分析分析」）
  [/逆向分析/g, '拆解分析'],
  // 逆向→拆解分析（逆向工程→拆解分析工程）；\n?$ 对齐 JS/Python 的 $ 语义分叉（JS 的 $ 不吃文末换行）
  [/逆向(?=[工分]|\n?$)/g, '拆解分析'],
  // 金标准→基准参照
  narrativeRule('jinbiaozhun'),
  // 组员跑路→成员交接
  [/组员跑路/g, '成员交接'],
];

const changed = [];
for (const f of tracked) {
  if (skip.test(f)) continue;
  let text = readFileSync(f, 'utf8'); // 读不到就抛：静默跳过曾把 quotepath 漏掉的残留藏了一整轮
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
