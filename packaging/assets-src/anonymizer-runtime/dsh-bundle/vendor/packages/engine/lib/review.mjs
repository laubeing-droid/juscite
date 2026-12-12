/** lca review：起本机复核面板（LegalTech CC 原生复核页）。律师复核并点“应用脱敏”后产物写到 --out、退出 0；中途退出退出 3。
 * 改了什么：本产品新写；主审改口 2026-12-09 三处缺陷修正——改用 runBridge echo 实时回放子进程输出（产品 privacy.js 对 stdout 逐 chunk 解析 review panel: 地址），不再退出后重复打印。 */
import { existsSync } from 'node:fs'
import { runBridge } from './vault.mjs'
export async function review({ matter, in: input, out, rules, work, autoWhenEmpty = false }) {
  const args = ['serve', '--matter', matter, '--in', input, '--out', out, '--work', work, ...(rules ? ['--rules', rules] : []), ...(autoWhenEmpty ? ['--auto-when-empty'] : [])]
  const r = await runBridge(args, { timeoutMs: 24 * 60 * 60 * 1000, echo: true })
  return r.code === 0 && existsSync(out) ? 0 : (r.timedOut ? 124 : (r.code || 1))
}
