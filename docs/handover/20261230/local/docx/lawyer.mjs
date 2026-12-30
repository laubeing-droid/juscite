import {resolve} from 'node:path'
import assert from 'node:assert/strict'
const {fixture} = await import(resolve('.github/scripts/probe-installed-lawyer.mjs'))
const {extractIntakeDocument} = await import(resolve('plugins/dsh-engine/workspace/intake-document.js'))
const original=await fixture()
const doc=await extractIntakeDocument({name:'合成合同.docx'},{stage:'local',original})
assert.match(doc.sourceText,/合成合同价款为100元。/)
assert.match(doc.sourceText,/表格中的交付日为六月一日。/)
console.log('PASS contract paragraph and table value')
