/** 内置脱敏引擎的公共 CLI（与产品 privacy.js、privacy-rules.js 的调用契约一致）。只在被当命令行入口执行时才分发。 */
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { applyFile, listFile } from '../../lib/rules-store.mjs'
import { doctor } from '../../lib/doctor.mjs'
import { review } from '../../lib/review.mjs'
import { restore } from '../../lib/restore.mjs'
import { batch } from '../../lib/batch.mjs'
import { docWork } from '../../lib/vault.mjs'
const HERE = fileURLToPath(import.meta.url)
const out = value => { process.stdout.write(JSON.stringify(value) + '\n'); return 0 }
async function stdinText() { const chunks = []; for await (const chunk of process.stdin) chunks.push(chunk); return Buffer.concat(chunks).toString('utf8') }
export function parse(argv) {
  const named = {}
  for (let i = 0; i < argv.length; i++) if (argv[i].startsWith('--')) named[argv[i].slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true
  return { command: argv[0], sub: argv[1] && !argv[1].startsWith('-') ? argv[1] : undefined, named }
}
export async function main(argv = process.argv.slice(2)) {
  const { command, sub, named } = parse(argv)
  const need = file => !!file && existsSync(file)
  if (command === 'doctor') return doctor()
  if (command === 'rules' && sub === 'list' && named.rules) return out(await listFile(named.rules))
  if (command === 'rules' && sub === 'apply' && named.rules) {
    try { return out(await applyFile(named.rules, JSON.parse((await stdinText()) || '{}'))) }
    catch (error) { const code = String(error?.message || ''); if (!code.startsWith('rules_')) throw error; process.stderr.write(code + '\n'); return 1 }
  }
  if (command === 'review') {
    if (!need(named.in) || !named.matter || !named.out) { process.stderr.write('privacy_review_arguments_invalid\n'); return 2 }
    return review({ matter: named.matter, in: named.in, out: named.out, rules: named.rules, work: docWork(named.matter), autoWhenEmpty: named['auto-when-empty'] !== undefined })
  }
  if (command === 'restore') {
    if (!need(named.in) || !named.out) { process.stderr.write('privacy_restore_arguments_invalid\n'); return 2 }
    return restore({ in: named.in, out: named.out, mapping: named.mapping, source: named.source, work: named.work || (named.matter ? docWork(named.matter) : undefined) })
  }
  if (command === 'batch') return batch({ in: named.in, out: named.out, rules: named.rules })
  process.stderr.write('lca_usage: doctor | rules list|apply --rules <file> | review --matter <id> --in <file> --out <file> [--rules <file>] [--auto-when-empty] | restore --in <file> --out <file> [--matter <id> | --work <dir>] [--mapping <json> --source <original-docx>] | batch --in <dir> --out <dir>\n')
  return 2
}
if (resolve(process.argv[1] || '') === HERE) process.exitCode = await main()
