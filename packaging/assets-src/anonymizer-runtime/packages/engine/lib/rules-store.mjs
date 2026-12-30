/** 规则库：一份 JSON 文档（--rules <file>）。纯函数与读写分开：privacy-rules.js 的校验入口直接用纯函数。 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
export const EMPTY_STORE = Object.freeze({ schemaVersion: 'custom-rules-v1', revision: 0, rules: [], blacklist: [], whitelist: [] })
const fail = code => { throw new Error(code) }
const isPlain = value => !!value && typeof value === 'object' && !Array.isArray(value)
const all = value => value === undefined ? [] : Array.isArray(value) ? value : [value]
export function applyRulesChange(store, change) {
  if (!isPlain(store) || store.schemaVersion !== 'custom-rules-v1') fail('rules_schema_unsupported')
  if (!isPlain(change) || !Number.isSafeInteger(change.revision)) fail('rules_bad_document')
  if (change.revision !== store.revision) fail('rules_revision_conflict')
  const next = structuredClone({ ...EMPTY_STORE, ...store }); const ids = new Set(next.rules.map(rule => rule.id))
  for (const rule of all(change.add)) {
    if (!isPlain(rule) || typeof rule.id !== 'string' || !rule.id || typeof rule.pattern !== 'string' || !rule.pattern) fail('rules_bad_rule')
    if (ids.has(rule.id)) fail('rules_add_exists')
    next.rules.push(rule); ids.add(rule.id)
  }
  for (const rule of all(change.update)) { const at = next.rules.findIndex(item => item.id === rule?.id); if (at < 0) fail('rules_update_missing'); next.rules[at] = { ...next.rules[at], ...rule } }
  for (const id of all(change.remove)) { const at = next.rules.findIndex(item => item.id === id); if (at < 0) fail('rules_remove_missing'); next.rules.splice(at, 1); ids.delete(id) }
  for (const id of all(change.enable)) { const rule = next.rules.find(item => item.id === id); if (!rule) fail('rules_enable_missing'); rule.enabled = true }
  for (const key of ['blacklist', 'whitelist']) for (const side of ['add', 'remove']) for (const value of all(change[key]?.[side])) {
    if (typeof value !== 'string' || !value) fail('rules_bad_rule')
    const set = new Set(next[key]); if (side === 'add') set.add(value); else set.delete(value); next[key] = [...set]
  }
  // Check the final state so a single edit can legitimately move a value between lists.
  const blocked = new Set(next.blacklist)
  if (next.whitelist.some(value => blocked.has(value))) fail('rules_list_conflict')
  const rows = change.spreadsheetHeaderSearchRows
  if (rows !== undefined) {
    // Older stores use a single count. The rule editor can also send explicit row numbers.
    if (!Number.isSafeInteger(rows) && !(Array.isArray(rows) && rows.length && rows.every(n => Number.isSafeInteger(n) && n > 0))) fail('rules_bad_rule')
    next.spreadsheetHeaderSearchRows = rows
  }
  next.revision = store.revision + 1
  return { store: next }
}
/** 规则能否编译：每个启用规则的正则都要能编译，否则抛 rules_bad_pattern。 */
export function compileCustomRules(store) {
  for (const rule of (store?.rules || []).filter(item => item.enabled !== false)) {
    try { new RegExp(rule.pattern) } catch { fail('rules_bad_pattern') }
  }
  return { ok: true }
}
export const list = store => { const { spreadsheetHeaderSearchRows, ...rest } = store; return { ...rest, ...(spreadsheetHeaderSearchRows === undefined ? {} : { spreadsheetHeaderSearchRows }) } }
const read = file => existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : structuredClone(EMPTY_STORE)
export const listFile = async file => list(read(file))
export async function applyFile(file, change) {
  const { store } = applyRulesChange(read(file), change)
  compileCustomRules(store)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file + '.tmp', JSON.stringify(store, null, 1), { mode: 0o600 }); renameSync(file + '.tmp', file)
  return list(store)
}
