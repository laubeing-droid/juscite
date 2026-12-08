window.__ModuleLoader__ = { load(module) { window.docsModule = module.factory(() => ({ createElement() {} })) } }
window.probe = { changes: [], updates: 0, errors: [] }
probe.open = async function (source) {
  probe.editor?.destroy(); probe.changes = []
  const bytes = await (await fetch(source)).arrayBuffer()
  probe.editor = await docsModule.createDocxEditor({ element: document.getElementById('editor'), toolbar: document.getElementById('toolbar'), bytes, filename: '合成文书.docx', assetBase: new URL('./vendor/', location.href).href,
    onChange() { probe.updates++ }, onChanges(snapshot) { probe.changes = snapshot.items }, onError(error) { probe.errors.push(error.message); document.getElementById('status').textContent = error.message } })
  document.getElementById('status').textContent = '合成 DOCX 已就绪'
}
window.probeReady = new Promise((resolve, reject) => document.addEventListener('DOMContentLoaded', () => probe.open('synthetic.docx').then(resolve, error => { probe.errors.push(error.message); document.getElementById('status').textContent = error.message; reject(error) }), { once: true }))
