/** lca batch：一个目录逐文件识别并出七样产物（脱敏副本、映射、报告 json/md/csv/html、selection）；单件失败不影响其它件。 */
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { ensureDir, runBridge } from './vault.mjs'
const OK = ['.docx', '.txt', '.md']
export async function batch({ in: dir, out, rules }) {
  if (!dir || !existsSync(dir) || !out) { process.stderr.write('privacy_batch_arguments_invalid\n'); return 2 }
  ensureDir(out)
  const results = []
  for (const name of readdirSync(dir, { withFileTypes: true }).filter(item => item.isFile()).map(item => item.name).sort()) {
    if (!OK.includes('.' + name.split('.').pop().toLowerCase())) { results.push({ file: name, status: 'skipped', reason: 'unsupported_type' }); continue }
    const r = await runBridge(['batch-one'], { input: { input: join(dir, name), outDir: out, rules: rules || null, whitelist: [] } })
    let value = {}
    try { value = JSON.parse(r.out) } catch {}
    results.push({ file: name, status: r.code === 0 && value.ok ? 'done' : 'failed', ...(value.output ? { output: value.output } : {}), ...(value.error ? { error: String(value.error) } : {}) })
  }
  process.stdout.write(JSON.stringify({ schemaVersion: 'batch-report/v1', results }) + '\n')
  return results.some(item => item.status === 'failed') ? 1 : 0
}
