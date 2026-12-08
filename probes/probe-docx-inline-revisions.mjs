/** Regression for original Mike run reconstruction, synthetic OOXML only. */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { applyTrackedEdits, resolveTrackedChange } from '../plugins/dsh-engine/docs/upstream/mike/docx-tracked-changes.mjs'

const root = mkdtempSync(join(tmpdir(), 'juscite-docx-inline-')), checks = []
const check = (name, value) => { assert.ok(value, name); checks.push(name) }
let seq = 0
const py = (code, args) => {
  const result = spawnSync('py', ['-X', 'utf8', '-c', code, ...args], { encoding: 'utf8', windowsHide: true })
  assert.equal(result.status, 0, result.stderr)
  return result.stdout
}
const fixture = paragraph => {
  const file = join(root, 'fixture-' + (++seq) + '.docx')
  py(`from zipfile import ZipFile;import sys
with ZipFile(sys.argv[1],'w') as z:
 z.writestr('word/document.xml','<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body><w:p>'+sys.argv[2]+'</w:p></w:body></w:document>')
 z.writestr('word/_rels/document.xml.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId7" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.invalid" TargetMode="External"/></Relationships>')
`, [file, paragraph])
  return readFileSync(file)
}
const xmlOf = bytes => {
  const file = join(root, 'result-' + (++seq) + '.docx'); writeFileSync(file, bytes)
  return py("from zipfile import ZipFile;import sys;print(ZipFile(sys.argv[1]).read('word/document.xml').decode())", [file])
}
const run = text => '<w:r><w:t>' + text + '</w:t></w:r>'
const oldDelete = '<w:del w:id="77" w:author="原律师"><w:r><w:delText>旧</w:delText></w:r></w:del>'
const two = [{ find: 'A', replace: 'X' }, { find: 'B', replace: 'Y' }]
const original = fixture(run('甲A') + oldDelete + run('B乙'))
const independent = await applyTrackedEdits(original, two)
let xml = xmlOf(independent.bytes)
check('同段两处独立修改均应用', independent.changes.length === 2 && independent.errors.length === 0)
check('两次修改中间旧删除修订与作者保留', /w:del[^>]*w:id="77"[^>]*w:author="原律师"/.test(xml) && xml.includes('旧'))
check('旧删除仍在两次修改之间', xml.indexOf('>X<') < xml.indexOf('w:id="77"') && xml.indexOf('w:id="77"') < xml.indexOf('>Y<'))
for (const action of ['accept', 'reject']) {
  const decided = await resolveTrackedChange(independent.bytes, independent.changes.flatMap(c => [c.insId, c.delId]).filter(Boolean), action)
  check(action + '本轮修订不处理前轮删除', xmlOf(decided.bytes).includes('w:id="77"'))
}
const crossing = await applyTrackedEdits(original, [{ find: 'AB', replace: 'XY' }])
check('单次跨旧删除明确拒绝而不隐式接受', crossing.changes.length === 0 && crossing.errors.length === 1 && xmlOf(crossing.bytes).includes('w:id="77"'))
const link = fixture(run('甲A') + '<w:hyperlink r:id="rId7">' + run('链接') + '</w:hyperlink>' + run('B乙'))
const aroundLink = await applyTrackedEdits(link, two)
xml = xmlOf(aroundLink.bytes)
check('超链接两侧独立修改保留链接原位置与关系ID', aroundLink.changes.length === 2 && xml.includes('r:id="rId7"') && xml.indexOf('>X<') < xml.indexOf('>链接<') && xml.indexOf('>链接<') < xml.indexOf('>Y<'))
const acrossLink = await applyTrackedEdits(link, [{ find: 'AB', replace: 'XY' }])
check('不把跳过的链接当不存在而跨过编辑', acrossLink.changes.length === 0 && acrossLink.errors.length === 1 && xmlOf(acrossLink.bytes).includes('r:id="rId7"'))
const tabbed = fixture('<w:r><w:t>A</w:t><w:tab/><w:t>B</w:t></w:r>')
const tabEdit = await applyTrackedEdits(tabbed, [{ find: 'A', replace: 'X' }])
check('包含制表符的复杂run具名拒绝且保留原对象', tabEdit.changes.length === 0 && tabEdit.errors.length === 1 && xmlOf(tabEdit.bytes).includes('w:tab'))
const result = { status: 'pass', checks, root }
writeFileSync(join(root, 'result.json'), JSON.stringify(result, null, 2))
console.log(JSON.stringify(result, null, 2))
