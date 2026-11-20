#!/usr/bin/env node
/**
 * probe-bug-bh14 — 回归守卫（原复现探针已翻转；台账 BH-14，中）。
 *
 * 原缺陷：packaging 资源树 resources/document/pipeline.py 缺 `import json` →
 * Step 5 `json.dumps` NameError（文档流水线跑至 Step 5 硬断）。
 * packaging/out/app-dir/resources/document/pipeline.py:152,187。
 * 资源树固有缺陷（换核零影响面）。
 *
 * 修复（FIX-14）：文件头 stdlib 导入块补 `import json`。修两处——
 * 组装源头快照 packaging/out/baseline-app-dir（robocopy-step 基线）与
 * 成品树 packaging/out/app-dir（electron-builder 直接打包源）；
 * 外部基底参照目录（原 ../juscite-kun-组员跑路前作品/build/app-dir，已归档
 * _archive-legacy/；实读=主仓 packaging/out 两份自副本）只读，
 * 未改动（见 FIX-14 交付 blocked 注记）。
 * 产物哈希基线重建随 E-3 业主裁定联动，不在本单收官。
 *
 * 本探针（回归守卫语义，全绿 = 缺陷不在）：静态断言两份 pipeline.py
 * 头部均含 `import json` 且体内存在 json.* 调用——任一份缺 import 即
 * 视为回归（重打丢修复 / 缺陷复活），exit 1。
 * 附带：直接 `python -c "import pipeline"` 级验证不可移植（CI 无 python
 * 保证），静态对表已足够钉住该缺陷形态。
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
// 成品树（electron-builder §4.4 直接打包源）+ 组装源头快照（robocopy-step 基线）
const COPIES = [
  join(ROOT, 'packaging', 'out', 'app-dir', 'resources', 'document', 'pipeline.py'),
  join(ROOT, 'packaging', 'out', 'baseline-app-dir', 'resources', 'document', 'pipeline.py'),
];

let failed = false;
for (const PY of COPIES) {
  const label = PY.replace(ROOT, '');
  if (!existsSync(PY)) {
    console.error(`PROBE FAIL [BH-14]: 资源树文件不存在 ${PY}（packaging 产物未在位——探针无法取证）`);
    process.exit(1);
  }
  const src = readFileSync(PY, 'utf8');
  const hasImportJson = /^import json\b/m.test(src);
  const jsonCalls = src.match(/json\.(dumps|loads|load)\b/g) ?? [];
  const jsonLines = [...src.matchAll(/^.*json\.(dumps|loads|load)\b.*$/gm)].map((m) => m[0].trim().slice(0, 80));

  console.log(`file: ${label}`);
  console.log(`import json present: ${hasImportJson}`);
  console.log(`json.* call sites: ${jsonCalls.length}`);
  for (const l of jsonLines) console.log(`  call: ${l}`);

  if (jsonCalls.length === 0) {
    console.error(`PROBE FAIL [BH-14] ${label}: 文件形态与预期不符（无 json.* 调用）——请人工核对`);
    process.exit(1);
  }
  if (!hasImportJson) {
    console.error(`REGRESS [BH-14] ${label}: 缺 import json，${jsonCalls.length} 处 json.* 调用将在运行时 NameError（Step 5 硬断）——缺陷回归（重打丢修复？）`);
    failed = true;
  }
}

if (failed) process.exit(1);
console.log('REGRESS-GUARD PASS [BH-14]: 两份 pipeline.py（app-dir + baseline-app-dir）均已含 import json，json.* 调用可解析（缺陷不在）');
console.log('NOTE [BH-14]: 产物哈希基线重建随 E-3 业主裁定联动，本探针不校验哈希');
process.exit(0);
