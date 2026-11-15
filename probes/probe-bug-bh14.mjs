#!/usr/bin/env node
/**
 * probe-bug-bh14 — confirmed 未修缺陷复现（台账 BH-14，中）。
 *
 * 缺陷：packaging 资源树 resources/document/pipeline.py 缺 `import json` →
 * Step 5 `json.dumps` NameError（文档流水线跑至 Step 5 硬断）。
 * packaging/out/app-dir/resources/document/pipeline.py:152,187。
 * 资源树固有缺陷（换核零影响面）；修复需重建哈希基线。
 *
 * 本探针：静态断言（文件内容探针，无 spawn）——模块头无 import json 且
 * 体内存在 json.* 调用 → 复现 BUG-CONFIRMED + exit 0。
 * 修复后本探针应翻绿：补 import json 后（需同步重建产物哈希基线）断言翻转。
 * 附带：直接 `python -c "import pipeline"` 级验证不可移植（CI 无 python 保证），
 * 静态对表已足够钉住该缺陷形态。
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PY = join(ROOT, 'packaging', 'out', 'app-dir', 'resources', 'document', 'pipeline.py');

if (!existsSync(PY)) {
  console.error(`PROBE FAIL [BH-14]: 资源树文件不存在 ${PY}（packaging 产物未在位——探针无法取证）`);
  process.exit(1);
}
const src = readFileSync(PY, 'utf8');
const hasImportJson = /^import json\b/m.test(src);
const jsonCalls = src.match(/json\.(dumps|loads|load)\b/g) ?? [];
const jsonLines = [...src.matchAll(/^.*json\.(dumps|loads|load)\b.*$/gm)].map((m) => m[0].trim().slice(0, 80));

console.log(`file: ${PY.replace(ROOT, '')}`);
console.log(`import json present: ${hasImportJson}`);
console.log(`json.* call sites: ${jsonCalls.length}`);
for (const l of jsonLines) console.log(`  call: ${l}`);

if (!hasImportJson && jsonCalls.length > 0) {
  console.log(`BUG-CONFIRMED [BH-14]: pipeline.py 缺 import json，${jsonCalls.length} 处 json.* 调用将在运行时 NameError（Step 5 硬断）`);
  process.exit(0);
}
if (hasImportJson && jsonCalls.length > 0) {
  console.log('NOT-REPRODUCED [BH-14]: import json 已补（可能已修复——请把断言翻转为回归守卫，并核对产物哈希基线已重建）');
  process.exit(2);
}
console.error('PROBE FAIL [BH-14]: 文件形态与预期不符（无 json.* 调用？）——请人工核对');
process.exit(1);
