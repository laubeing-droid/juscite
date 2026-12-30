import {resolve} from 'node:path'
import {readFileSync} from 'node:fs'
import {strict as assert} from 'node:assert'
const intake=await import(resolve('plugins/dsh-engine/workspace/intake-document.js'))
const input=readFileSync(new URL('./normal.docx',import.meta.url))
const doc=await intake.extractIntakeDocument({name:'normal.docx'}, {stage:'local',original:input})
assert.match(doc.sourceText,/TEST DOCX 12345/)
console.log('PASS intake: paragraph read')
