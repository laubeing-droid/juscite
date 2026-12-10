/** Original DOCX + real DSH Host, synthetic material only. */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { ensureAbiCompatibleNode } from './rig.mjs'
ensureAbiCompatibleNode()
const repo = resolve(import.meta.dirname, '..'), root = mkdtempSync(join(tmpdir(), 'juscite-docx-host-'))
Object.assign(process.env, { DSH_HOME: join(root, 'dsh'), JUSCITE_DATA_DIR: join(root, 'data'), JUSCITE_DOCS_DB: join(root, 'docs.db'),
  JUSCITE_SKILL_ROOTS: join(repo, 'packaging/assets-src/skills'), JUSCITE_USER_SKILL_ROOT: join(root, 'skills') })
const imp = name => import(pathToFileURL(join(repo, 'runtime/dist', name)).href)
const { openStore } = await imp('store/db.js'), { EventBus } = await imp('server/events.js')
const { ApprovalGate } = await imp('server/approval-gate.js'), { UserInputGate } = await imp('server/user-input-gate.js')
const { DshPluginHost } = await imp('host/dsh/host.js')
const store = openStore(process.env.JUSCITE_DATA_DIR), bus = new EventBus(store)
const host = new DshPluginHost({ dataDir: process.env.JUSCITE_DATA_DIR, store, bus, gate: new ApprovalGate(store, bus), userInputGate: new UserInputGate(), approvalPolicy: 'auto' })
const checks = [], check = (name, value) => { assert.ok(value, name); checks.push(name) }
const api = async (path, body, expected = 200) => {
  const url = new URL('/api/juscite-docs' + path, 'http://127.0.0.1'), route = host.connectionFetchResolve(url.pathname)
  assert.ok(route, 'route ' + path)
  const response = await route.fetch(new Request(url, { method: body === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }))
  const value = await response.json(); assert.equal(response.status, expected, JSON.stringify(value)); return value
}
let call = 0
const tool = async (name, args) => {
  const id = 'docxprobe_' + (++call); store.createThread({ id, title: id, status: 'idle', mode: 'agent' }); store.createTurn({ id: 'turn_' + id, thread_id: id, status: 'running' })
  return host.moduleHost().toolsOf('juscite.bridge.juscite-docs').find(value => value.name === name).run(args, { threadId: id, turnId: 'turn_' + id, callId: 'call_' + id, mode: 'agent' })
}
try {
  const mounted = await host.mountPackage(join(repo, 'plugins/dsh-engine/docs'))
  if (mounted[0]?.status !== 'started') console.error(mounted)
  check('真实DSH挂载', mounted[0]?.status === 'started')
  const fixture = join(root, '合成合同.docx')
  const created = spawnSync('py', ['-X', 'utf8', '-c', `
import sys
from zipfile import ZipFile,ZIP_DEFLATED
ns='http://schemas.openxmlformats.org/wordprocessingml/2006/main'
with ZipFile(sys.argv[1],'w',ZIP_DEFLATED) as z:
 z.writestr('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
 z.writestr('_rels/.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
 z.writestr('word/document.xml','<w:document xmlns:w="'+ns+'"><w:body><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>合成合同价款为100元。</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>表格中的交付日为六月一日。</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:p><w:ins w:id="99" w:author="原审阅者"><w:r><w:t>原有待决修订</w:t></w:r></w:ins></w:p><w:sectPr/></w:body></w:document>')
 z.writestr('word/header1.xml','<w:hdr xmlns:w="'+ns+'"><w:p><w:r><w:t>合成页眉</w:t></w:r></w:p></w:hdr>')
`, fixture], { encoding: 'utf8', windowsHide: true })
  assert.equal(created.status, 0, created.stderr)
  const original = readFileSync(fixture), imported = await api('/docx/import', { filename: '合成合同.docx', contentBase64: original.toString('base64') })
  const id = imported.document.id
  check('原件导入r1', imported.revision === 1)
  const opened = await api('/docx/open?documentId=' + id)
  check('原件字节保全', Buffer.from(opened.contentBase64, 'base64').equals(original))
  const read = await tool('docx_read', { document_id: id })
  check('Agent可读正文与表格', read.text.includes('100元') && read.text.includes('六月一日'))
  const edited = await tool('docx_edit', { document_id: id, expected_revision: 1, edits: [{ find: '100元', replace: '200元', reason: '合成核对' }] })
  check('Agent原生修订升版', edited.status === 'applied' && edited.revision === 2 && edited.changes.length === 1)
  const changes = await api('/docx/changes?documentId=' + id)
  check('侧栏修改事件有前后文与XML编号', changes.items.some(value => value.before === '1' && value.after === '2' && value.changeIds.length === 2 && value.callId))
  check('r1仍可字节回读', Buffer.from((await api('/docx/open?documentId=' + id + '&revision=1')).contentBase64, 'base64').equals(original))
  await api('/docx/save', { documentId: id, expectedRevision: 1, contentBase64: original.toString('base64') }, 409)
  check('旧页面保存409不覆盖', (await api('/docx/open?documentId=' + id)).revision === 2)
  await api('/documents/update', { id, expected_revision: 1, title: '过期修改' }, 409)
  await api('/documents/update', { id, content: '只改文字副本' }, 409)
  check('旧文书工具不能绕开版本或造成原件与正文分叉', (await api('/docx/open?documentId=' + id)).revision === 2)
  const beforeAccept = await api('/docx/open?documentId=' + id)
  const accepted = await api('/docx/decide', { document_id: id, expected_revision: 2, change_ids: edited.changes.flatMap(c => [c.delId, c.insId]).filter(Boolean), action: 'accept' })
  check('接受原生修订升版', accepted.revision === 3)
  check('接受后读取新正文', (await tool('docx_read', { document_id: id })).text.includes('200元'))
  const guarded = await tool('docx_edit', { document_id: id, expected_revision: 3, edits: [{ find: '原有待决修订', replace: '不得覆盖' }] })
  check('未决修订重叠拒绝且不升版', guarded.status === 'not_applied' && guarded.revision === 3 && guarded.errors.length > 0)
  const version = (await api('/documents/versions?id=' + id)).versions.find(value => value.revision === 1)
  check('历史版登记原件路径', version.source_mode === 'preserved_original' && version.attachment_path)
  const restored = await api('/documents/restore-version', { id, versionId: version.id })
  check('恢复同一文书且升版', restored.document.id === id && restored.document.revision === 4)
  check('恢复原件而非仅正文', Buffer.from((await api('/docx/open?documentId=' + id)).contentBase64, 'base64').equals(original))
  writeFileSync(join(root, 'after-agent.docx'), Buffer.from(beforeAccept.contentBase64, 'base64'))
  // P03-W04 基线适配（G011 主项）：docx_edit 改走宿主引擎后，引擎保存会剥掉未编辑
  // XML 部件可选的 <?xml?> 声明（XML 规范声明可选，部件内容逐字相同）——页眉比较
  // 改为剥声明后逐字节比较；document.xml 仍要求原生 w:ins/w:del 与粗体在位。
  const preserved = spawnSync('py', ['-c', `from zipfile import ZipFile;import sys,re; a=ZipFile(sys.argv[1]);b=ZipFile(sys.argv[2]); strip=lambda x: re.sub(rb'^<\\?xml[^>]*\\?>\\s*', b'', x); assert strip(a.read('word/header1.xml'))==strip(b.read('word/header1.xml')); x=b.read('word/document.xml');assert b'w:ins' in x and b'w:del' in x and b'w:b' in x;print('PASS')`, fixture, join(root, 'after-agent.docx')], { encoding: 'utf8', windowsHide: true })
  check('原生w:ins/w:del与粗体、页眉保留', preserved.status === 0)
  await api('/docx/import', { filename: 'bad.docx', contentBase64: Buffer.from('not-a-docx').toString('base64') }, 400)
  check('错误文件明确拒绝', true)
  console.log(JSON.stringify({ status: 'pass', checks, root }, null, 2))
  writeFileSync(join(root, 'result.json'), JSON.stringify({ status: 'pass', checks, root }, null, 2))
} finally { await host.disposeAllAsync() }
