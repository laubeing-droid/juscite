const { app, BrowserWindow } = require('electron')
const { mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const output = join(__dirname, 'output')
mkdirSync(output, { recursive: true })
app.setPath('userData', join(output, 'onlyoffice-conformance-profile'))
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, width: 1500, height: 1100, webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: false } })
  window.webContents.on('console-message', (_event, level, message) => console.log(level + ': ' + message))
  try {
    await window.loadFile(join(__dirname, 'onlyoffice-file.html'))
    const result = await window.webContents.executeJavaScript(`(async () => {
      await probeReady;
      const files=[];
      const save=async name=>{ const bytes=await probe.editor.save(); let binary=''; for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768));files.push({name,base64:btoa(binary)}); };
      await probe.open('synthetic.docx');
      const api=probe.editor.nativeApi(), inner=probe.editor.frame.contentDocument.querySelector('iframe[name=frameEditor]').contentWindow, edits=[];
      for(const [before,after] of [['人民币壹仟元','人民币贰仟元'],['合成页眉：Juscite','已编辑页眉：Juscite'],['合成页脚：非真实案件','已编辑页脚：非真实案件']]) {
        const search=new inner.AscCommon.CSearchSettings();search.put_Text(before);const found=api.asc_findText(search,true);if(found)api.asc_AddText(after);edits.push({before,after,found});
      }
      await save('onlyoffice-table-stories.docx');
      const decisions=[];
      for(const decision of ['reject','accept']) {
        await probe.open('output/pending.docx');
        const rows=probe.editor.refreshChanges(), agent=rows.filter(row=>row.author==='合成Agent');
        let located=false; if(agent[0]) {await probe.editor.locate(agent[0].id);located=true;}
        for(const row of agent)await probe.editor.decide(row.id,decision);
        decisions.push({decision,agentRevisions:agent.length,located,remaining:probe.editor.refreshChanges().map(row=>({author:row.author,type:row.type}))});
        await save('onlyoffice-'+decision+'.docx');
      }
      return {edits,decisions,errors:probe.errors,files};
    })()`)
    for (const file of result.files) writeFileSync(join(output, file.name), Buffer.from(file.base64, 'base64'))
    delete result.files
    writeFileSync(join(output, 'onlyoffice-conformance.json'), JSON.stringify(result, null, 2))
    console.log(JSON.stringify(result)); window.destroy(); app.exit(result.errors.length ? 1 : 0)
  } catch (error) { console.error(error); window.destroy(); app.exit(1) }
})
