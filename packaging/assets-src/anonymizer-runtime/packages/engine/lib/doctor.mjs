/** doctor：给产品 privacy-rules.js 的就绪检查用。内置引擎没有 NER 模型，如实报 rules-only。 */
import { runBridge } from './vault.mjs'
export async function doctor() {
  const r = await runBridge(['doctor'])
  let report
  try { report = JSON.parse(r.out) } catch { report = { ok: false, python: { ok: false }, missing: ['python'] } }
  process.stdout.write(JSON.stringify({ schemaVersion: 'doctor-report-v0', engine: { name: 'juscite-builtin-anonymizer', version: '0.1.0', mode: 'offline-rules' }, python: report.python, nerModel: { integrity: 'rules-only', origin: 'none' }, ep: { onnxruntimeNode: 'absent' }, ...(Array.isArray(report.missing) && report.missing.length ? { missing: report.missing } : {}) }) + '\n')
  return r.code === 0 ? 0 : 1
}
