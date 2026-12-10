/** 内置脱敏引擎的公开面（与产品 privacy.js、privacy-rules.js 的调用契约一致）。 */
import { mkdirSync } from 'node:fs'
import { applyRulesChange, compileCustomRules, list } from '../lib/rules-store.mjs'
export async function createLocalAnonymizerService({ vaultDir } = {}) {
  if (!vaultDir) throw new Error('privacy_document_not_configured')
  mkdirSync(vaultDir, { recursive: true, mode: 0o700 })
  return { async close() {} }
}
export { applyRulesChange, compileCustomRules, list }
