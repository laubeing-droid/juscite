// Synthetic only: repeated text across paragraphs and twice inside one paragraph.
import { readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { applyTrackedEdits } from '../../upstream/mike/docx-tracked-changes.mjs'
const output = fileURLToPath(new URL('./output/', import.meta.url))
execFileSync('py', ['-3', '-c', `from docx import Document
from pathlib import Path
d=Document()
for text in ['第一项费用100元，应付。','第二项费用100元，应付。','甲项费用100元；乙项费用100元。']: d.add_paragraph(text)
d.save(Path(${JSON.stringify(output)})/'repeated-base.docx')`])
const edits = [
  ['第一项费用', '，应付。'], ['第二项费用', '，应付。'],
  ['甲项费用', '；乙项费用'], ['乙项费用', '。'],
].map(([context_before, context_after]) => ({ find: '100元', replace: '200元', context_before, context_after }))
const result = await applyTrackedEdits(readFileSync(output + 'repeated-base.docx'), edits, { author: '合成Agent' })
if (result.errors.length) throw new Error(JSON.stringify(result.errors))
writeFileSync(output + 'repeated.docx', result.bytes)
writeFileSync(output + 'repeated-events.json', JSON.stringify(result.changes.map(row => ({
  id: row.id, before: row.deletedText, after: row.insertedText, author: '合成Agent', status: 'applied',
  contextBefore: row.contextBefore, contextAfter: row.contextAfter, paragraphIndex: row.paragraphIndex,
})), null, 2))
