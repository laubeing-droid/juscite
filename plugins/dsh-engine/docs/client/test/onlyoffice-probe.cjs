const { app, BrowserWindow } = require('electron')
const { mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const output = join(__dirname, 'output')
mkdirSync(output, { recursive: true })
app.setPath('userData', join(output, 'onlyoffice-profile'))
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, width: 1500, height: 1000, webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true } })
  window.webContents.on('console-message', (_event, level, message) => console.log(level + ': ' + message))
  try {
    await window.loadURL('http://127.0.0.1:4178/onlyoffice/index.html?file=http%3A%2F%2F127.0.0.1%3A4178%2Ftest%2Fobjects.docx&lang=zh-CN')
    let result
    for (let attempt = 0; attempt < 90; attempt++) {
      result = await window.webContents.executeJavaScript(`(() => {
        const frame=document.querySelector('iframe[name="frameEditor"]'); const inner=frame?.contentWindow; const api=inner?.editor || inner?.Asc?.editor;
        return {ready:!!api?.WordControl?.m_oLogicDocument,top:document.body.innerText.slice(0,200),frame:frame?.src,buttons:inner?.document.body.innerText.slice(0,300),methods:api?['asc_getChartObject','asc_editChartDrawingObject','asc_AddMath','asc_addShape','asc_SetTrackRevisions','asc_AcceptChanges','asc_RejectChanges'].map(key=>[key,typeof api[key]]):[]};
      })()`)
      if (result.ready) break
      await new Promise(resolve => setTimeout(resolve, 1000))
    }
    writeFileSync(join(output, 'onlyoffice-probe.json'), JSON.stringify(result, null, 2))
    writeFileSync(join(output, 'onlyoffice-probe.png'), (await window.webContents.capturePage()).toPNG())
    console.log(JSON.stringify(result))
    window.destroy(); app.exit(result.ready ? 0 : 1)
  } catch (error) { console.error(error); window.destroy(); app.exit(1) }
})
