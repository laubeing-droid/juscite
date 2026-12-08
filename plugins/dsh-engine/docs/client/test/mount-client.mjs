import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { EventBus } from '../../../../../runtime/dist/server/events.js'
import { ApprovalGate } from '../../../../../runtime/dist/server/approval-gate.js'
import { UserInputGate } from '../../../../../runtime/dist/server/user-input-gate.js'
import { DshPluginHost } from '../../../../../runtime/dist/host/dsh/host.js'
const root = mkdtempSync(join(tmpdir(), 'juscite-docx-client-'))
process.env.JUSCITE_DATA_DIR = root
process.env.JUSCITE_DOCS_DB = join(root, 'docs.db')
const store = {}, bus = new EventBus(store)
const host = new DshPluginHost({ dataDir: root, store, bus, gate: new ApprovalGate(store, bus), userInputGate: new UserInputGate(), approvalPolicy: 'auto' })
try {
  const reports = await host.mountPackage(fileURLToPath(new URL('../../', import.meta.url)))
  assert.ok(reports.some(report => report.status === 'started'), JSON.stringify(reports))
  const bundle = host.clientBundles().find(bundle => bundle.plugin === '@juscite/dsh-docs')
  assert.equal(bundle.platform, 'web')
  const code = readFileSync(bundle.file, 'utf8')
  let plugin
  runInNewContext(code, { window: { __ModuleLoader__: { load(entry) { assert.equal(entry.id, '@juscite/dsh-docs/client'); plugin = entry.factory(() => ({ createElement() {} })) } } } })
  const slots = []
  plugin.apply({ effect() {}, slots: { register(metadata) { slots.push(metadata) } } })
  assert.ok(slots.some(slot => slot.key === 'docs-writing' && slot.scope === 'application' && slot.category === 'documents'))
  const result = { package_mount: 'pass', client_bundle_discovery: 'pass', platform: bundle.platform, file: bundle.file, module_id: '@juscite/dsh-docs/client', slot: slots[0] }
  writeFileSync(fileURLToPath(new URL('./output/client-mount.json', import.meta.url)), JSON.stringify(result, null, 2))
  console.log(JSON.stringify(result))
} finally {
  host.disposeAll()
  assert.ok(resolve(root).startsWith(resolve(tmpdir()) + sep + 'juscite-docx-client-'))
  rmSync(root, { recursive: true, force: true })
}
