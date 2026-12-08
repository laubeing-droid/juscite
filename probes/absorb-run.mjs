/** 跑一个组的吸收套件：node probes/absorb-run.mjs <组> [包号 ...]；不传包号＝整组。 */
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { sections } from './absorb-suite.mjs';
const here = dirname(fileURLToPath(import.meta.url));
const [group, ...only] = process.argv.slice(2);
if (!group || !/^[A-Za-z0-9]+$/.test(group)) { console.error('usage: node probes/absorb-run.mjs <组> [包号 ...]'); process.exit(2); }
const file = join(here, 'absorb-' + group + '.suite.mjs');
if (!existsSync(file)) { console.error('absorb_suite_missing: ' + group); process.exit(2); }
// 施工单字面为 await import(file)；实测 Windows 下绝对路径直入 import 抛 ERR_UNSUPPORTED_ESM_URL_SCHEME（protocol 'c:'），按同义修正为 file:// URL。
await import(pathToFileURL(file).href);
const picked = sections.filter(s => !only.length || only.includes(s.id));
for (const id of only) if (!picked.some(s => s.id === id)) { console.error('absorb_section_missing: ' + id); process.exit(2); }
let failed = 0;
for (const s of picked) {
  try { await s.body(); console.log('PASS ' + s.id); }
  catch (error) { failed++; console.log('FAIL ' + s.id + ': ' + (error && error.message)); }
}
console.log(`ABSORB ${group} ${picked.length - failed}/${picked.length}`);
process.exit(failed ? 1 : 0);
