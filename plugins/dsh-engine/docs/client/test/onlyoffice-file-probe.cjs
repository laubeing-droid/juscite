const { app, BrowserWindow } = require('electron')
const { mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const output = join(__dirname, 'output')
mkdirSync(output, { recursive: true })
app.setPath('userData', join(output, 'onlyoffice-file-profile'))
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, width: 1500, height: 1100, webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: false } })
  window.webContents.on('console-message', (_event, level, message) => console.log(level + ': ' + message))
  try {
    await window.loadFile(join(__dirname, 'onlyoffice-file.html'))
    const result = await window.webContents.executeJavaScript(`(async () => {
      await probeReady; await new Promise(resolve=>setTimeout(resolve,2500));
      const api=probe.editor.nativeApi(), inner=probe.editor.frame.contentDocument.querySelector('iframe[name=frameEditor]').contentWindow;
      const edits=[];
      for(const [before,after] of [['对象前的可编辑中文。','对象前已修改。'],['VML 合成文本框内容','VML 文本框已经修改'],['x=1','x=2']]) {
        const settings=new inner.AscCommon.CSearchSettings(); settings.put_Text(before);
        const found=api.asc_findText(settings,true);
        if(found) api.asc_AddText(after);
        edits.push({before,after,found});
      }
      const doc=api.GetDocument(); const chartWrappers=typeof doc.GetAllCharts==='function'?doc.GetAllCharts():[]; const chartChanged=chartWrappers[0]?.SetSeriaValues([15,25],0); const saved=await probe.editor.save(); let binary=''; for(let i=0;i<saved.length;i+=32768) binary+=String.fromCharCode(...saved.subarray(i,i+32768));
      return {ready:true, edits,chartWrappers:chartWrappers.length,chartChanged, drawingMethods:['GetDocument','CreateParagraph','CreateChart'].map(key=>[key,typeof api[key]]), docMethods:typeof api.GetDocument==='function'?Object.getOwnPropertyNames(Object.getPrototypeOf(api.GetDocument())).filter(key=>/GetAll|GetElement|GetSections|Search/.test(key)):[], methods:['asc_getChartObject','asc_editChartDrawingObject','asc_AddMath','StartAddShape','asc_SetTrackRevisions','asc_AcceptChanges','asc_RejectChanges'].map(key=>[key,typeof api[key]]),revisions:probe.changes,errors:probe.errors,bytes:btoa(binary)};
    })()`)
    writeFileSync(join(output, 'onlyoffice-object-edited.docx'), Buffer.from(result.bytes, 'base64')); delete result.bytes
    writeFileSync(join(output, 'onlyoffice-file.json'), JSON.stringify(result, null, 2))
    await new Promise(resolve=>setTimeout(resolve,1500)); writeFileSync(join(output, 'onlyoffice-file.png'), (await window.webContents.capturePage()).toPNG())
    window.webContents.sendInputEvent({type:'mouseDown',x:500,y:650,button:'left',clickCount:1}); window.webContents.sendInputEvent({type:'mouseUp',x:500,y:650,button:'left',clickCount:1});
    await new Promise(resolve=>setTimeout(resolve,150)); window.webContents.sendInputEvent({type:'mouseDown',x:500,y:650,button:'left',clickCount:1}); window.webContents.sendInputEvent({type:'mouseUp',x:500,y:650,button:'left',clickCount:1});
    const chartInfo=await window.webContents.executeJavaScript(`(() => {const api=probe.editor.nativeApi(), chart=api.asc_getChartObject(); return {chart:!!chart,keys:chart?Object.keys(chart):[],series:chart?chart.asc_getSeries().map(ser=>({keys:Object.keys(ser),methods:Object.getOwnPropertyNames(Object.getPrototypeOf(ser)).filter(key=>/val|name|point|data|cache/i.test(key))})):[],methods:chart?Object.getOwnPropertyNames(Object.getPrototypeOf(chart)).filter(key=>/series|seria|val|data/i.test(key)):[]};})()`)
    console.log('chartInfo:'+JSON.stringify(chartInfo))
    console.log(JSON.stringify(result))
    window.destroy(); app.exit(result.errors.length ? 1 : 0)
  } catch (error) { console.error(error); window.destroy(); app.exit(1) }
})
