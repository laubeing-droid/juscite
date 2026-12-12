/** 内置脱敏引擎的公开面（与产品 privacy.js、privacy-rules.js 的调用契约一致）。 */
import { mkdirSync } from 'node:fs'
import { runBridge } from '../lib/vault.mjs'
import { applyRulesChange, compileCustomRules, list } from '../lib/rules-store.mjs'
export async function createLocalAnonymizerService({ vaultDir } = {}) {
  if (!vaultDir) throw new Error('privacy_document_not_configured')
  mkdirSync(vaultDir, { recursive: true, mode: 0o700 })
  return { async close() {} }
}
export { applyRulesChange, compileCustomRules, list }

async function visual(command, input, failure) {
  const r = await runBridge([command], { input })
  if (r.code !== 0) throw new Error(failure)
  return JSON.parse(r.out)
}
/** PDF 视觉涂黑：入参出参都是 JSON，重活经 Python 桥。renderVisualPage({pdfBase64,page,scale}) → {pngBase64,width,height}；rebuildVisualPdf({pdfBase64,boxes:[{page,x,y,w,h}],scale}) → {pdfBase64,pages}（坐标按 PDF 点、左下角原点）。 */
export const renderVisualPage = input => visual('pdf-render', input, 'privacy_visual_render_failed')
export const rebuildVisualPdf = input => visual('pdf-burn', input, 'privacy_visual_burn_failed')
