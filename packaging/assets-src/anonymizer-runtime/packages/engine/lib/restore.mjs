/** lca restore：.txt＝把带占位符的回函按映射还原（回执一行 JSON 打在 stderr）；.docx＋--mapping＝按映射整份还原（严格）。 */
import { runBridge } from './vault.mjs'
export async function restore({ in: input, out, mapping, source, work }) {
  const isDoc = /[.]docx$/i.test(input)
  if (isDoc && !mapping) { process.stderr.write('privacy_restore_mapping_required\n'); return 2 }
  if (isDoc && !source) { process.stderr.write('privacy_restore_source_required\n'); return 2 }
  if (!isDoc && !work) { process.stderr.write('privacy_restore_work_required\n'); return 2 }
  const args = isDoc ? ['doc-restore', '--in', input, '--out', out, '--mapping', mapping, '--source', source] : ['text-restore', '--in', input, '--out', out, '--work', work]
  const r = await runBridge(args)
  process.stderr.write(r.err)
  return r.code
}
