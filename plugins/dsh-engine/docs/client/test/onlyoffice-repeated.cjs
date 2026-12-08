const { app, BrowserWindow } = require('electron')
const { mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const output = join(__dirname, 'output')
mkdirSync(output, { recursive: true })
app.setPath('userData', join(output, 'onlyoffice-repeated-profile'))
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, width: 1500, height: 1100, webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: false } })
  try {
    await window.loadFile(join(__dirname, 'onlyoffice-file.html'))
    const result = await window.webContents.executeJavaScript(`(async () => {
      await probeReady; await probe.open('output/repeated.docx');
      const proposals=await (await fetch('output/repeated-events.json')).json();
      const initial=probe.editor.refreshChanges(), grouped=docsModule.groupAgentChanges(initial,proposals), decisions=[];
      if(grouped.length!==4||grouped.some(row=>row.nativeIds?.length!==2))throw new Error('Repeated agent edits did not form four independent cards');
      for(let i=0;i<proposals.length;i++) {
        const row=docsModule.groupAgentChanges(probe.editor.refreshChanges(),proposals).find(row=>row.proposalId===proposals[i].id);
        if(!row)throw new Error('Missing proposal '+i);
        await probe.editor.locate(row.nativeIds[0]);
        const decision=i%2===0?'accept':'reject';
        for(const id of row.nativeIds)await probe.editor.decide(id,decision);
        proposals[i].status=decision==='accept'?'accepted':'rejected';
        decisions.push({proposalId:row.proposalId,decision,located:true,remaining:probe.editor.refreshChanges().length});
      }
      const bytes=await probe.editor.save();let binary='';for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768));
      return {initial,grouped,decisions,remaining:probe.editor.refreshChanges(),errors:probe.errors,base64:btoa(binary)};
    })()`)
    writeFileSync(join(output, 'onlyoffice-repeated-decided.docx'), Buffer.from(result.base64, 'base64')); delete result.base64
    writeFileSync(join(output, 'onlyoffice-repeated.json'), JSON.stringify(result, null, 2))
    console.log(JSON.stringify(result)); window.destroy(); app.exit(result.errors.length || result.remaining.length ? 1 : 0)
  } catch (error) { console.error(error); window.destroy(); app.exit(1) }
})
