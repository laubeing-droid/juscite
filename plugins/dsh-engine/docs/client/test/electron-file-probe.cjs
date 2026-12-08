// Uses the repository's installed Electron to verify the shipped ESM/worker assets over file:.
const { app, BrowserWindow } = require('electron')
const { mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const output = join(__dirname, 'output')
mkdirSync(output, { recursive: true })
app.setPath('userData', join(output, 'electron-profile'))
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, width: 1400, height: 1000, webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true } })
  const errors = []
  window.webContents.on('console-message', (_event, level, message) => { if (level >= 3) errors.push(message) })
  try {
    await window.loadFile(join(__dirname, 'editor.html'))
    const result = await window.webContents.executeJavaScript(`(async () => {
      await probeReady;
      const ids = await probe.editor.propose({before:'付款期限为30日。',after:'付款期限为90日。',author:'Electron合成Agent'});
      await probe.editor.locate(ids[0]);
      await probe.editor.decide(ids[0], 'accept');
      const bytes = await probe.editor.save();
      let binary = ''; for (let i=0;i<bytes.length;i+=32768) binary += String.fromCharCode(...bytes.subarray(i,i+32768));
      return {text:await probe.editor.instance.getDocumentApi().getText({}), changes:probe.changes.map(row=>({id:row.id,author:row.author})), errors:probe.errors, bytes:btoa(binary)};
    })()`)
    writeFileSync(join(output, 'electron-file.docx'), Buffer.from(result.bytes, 'base64'))
    delete result.bytes
    result.consoleErrors = errors
    writeFileSync(join(output, 'electron-file.json'), JSON.stringify(result, null, 2))
    console.log(JSON.stringify(result))
    window.destroy(); app.exit(result.errors.length ? 1 : 0)
  } catch (error) { console.error(error); window.destroy(); app.exit(1) }
})
