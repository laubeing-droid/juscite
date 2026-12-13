/** lca batch：一个目录逐文件识别并出七种产物（JSON/CSV/HTML、标注、遮蔽、映射、selection）及兼容输出（Markdown 识别报告、可逆副本）；单件失败不影响其它件。 */
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { basename, extname, join, relative } from 'node:path'
import { ensureDir, runBridge } from './vault.mjs'
const OK = ['.docx', '.txt', '.md', '.pdf']
export async function batch({ in: dir, out, rules }) {
  if (!dir || !existsSync(dir) || !out) { process.stderr.write('privacy_batch_arguments_invalid\n'); return 2 }
  ensureDir(out)
  const results = []
  const names = readdirSync(dir, { withFileTypes: true }).filter(item => item.isFile()).map(item => item.name).sort()
  const stems = new Map()
  for (const name of names.filter(name => OK.includes(extname(name).toLowerCase()))) {
    const stem = basename(name, extname(name)).toLowerCase()
    stems.set(stem, (stems.get(stem) || 0) + 1)
  }
  for (const name of names) {
    if (!OK.includes('.' + name.split('.').pop().toLowerCase())) { results.push({ file: name, status: 'skipped', reason: 'unsupported_type' }); continue }
    // Keep output names independent when different input extensions share one stem.
    const stem = basename(name, extname(name))
    const directory = stems.get(stem.toLowerCase()) > 1 ? join(out, name + '.artifacts') : out
    const r = await runBridge(['batch-one'], { input: { input: join(dir, name), outDir: directory, rules: rules || null, whitelist: [] } })
    let value
    try { value = JSON.parse(r.out) } catch { value = null }
    if (r.code !== 0 || !value?.ok) {
      results.push({ file: name, status: 'failed', reason: 'privacy_batch_item_failed' })
      continue
    }
    const report = relative(out, join(directory, stem + '.report.json')).replaceAll('\\', '/')
    if (extname(name).toLowerCase() === '.pdf') {
      results.push({ file: name, status: 'preview', report, ...value.preview })
      continue
    }
    results.push({ file: name, status: 'done', output: value.output, report,
      selection: relative(out, join(directory, stem + '.selection.json')).replaceAll('\\', '/') })
  }
  const manifest = { schemaVersion: 'batch-report/v1', results }
  writeFileSync(join(out, 'batch-report.json'), JSON.stringify(manifest, (key, value) => key === 'output' ? undefined : value) + '\n', { mode: 0o600 })
  process.stdout.write(JSON.stringify(manifest) + '\n')
  return results.some(item => item.status === 'failed') ? 1 : 0
}
