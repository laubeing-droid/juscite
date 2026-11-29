#!/usr/bin/env node
/**
 * Import boundary gate (SPEC §10): `@opencode-ai/*` 在 runtime/src 全域禁装。
 *
 * 历史（2026-11-17 原口径）：仅 delegate/ 层可 import（其余 runtime 保持内核无关）。
 * #165 S4R（2026-11-30）清退重锚：旧内核 SDK 随 OpenCode 全仓清退出树（§6.1），
 * 豁免面随之撤除——runtime/src **任何文件（含 delegate/）**出现 `@opencode-ai`
 * 即违规（防旧 SDK 回装；生产执行核=Pi Agent Core 1.7.0，见 delegate/pi-delegate.ts）。
 * Exit 0 = clean, exit 1 = violation (with the offending file:line).
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'runtime', 'src');
const violations = [];

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (p.endsWith('.ts')) yield p;
  }
}

for (const file of walk(root)) {
  const rel = relative(root, file).replace(/\\/g, '/');
  const src = readFileSync(file, 'utf8');
  src.split(/\r?\n/).forEach((line, i) => {
    if (/@opencode-ai/.test(line)) violations.push(`${rel}:${i + 1}: ${line.trim().slice(0, 100)}`);
  });
}

if (violations.length > 0) {
  console.error('IMPORT BOUNDARY VIOLATIONS (@opencode-ai retired - forbidden anywhere in runtime/src, #165 S4R):');
  for (const v of violations) console.error('  ' + v);
  process.exit(1);
}
console.log('PASS: import boundary clean (no @opencode-ai anywhere in runtime/src - SDK retired #165 S4R)');
