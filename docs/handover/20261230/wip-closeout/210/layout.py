"""Run inside a disposable shell-source snapshot on Linux with its existing build dependencies."""
from pathlib import Path
import subprocess
from playwright.sync_api import sync_playwright

root = Path('src/renderer/src')
guard = (root / 'components/chat/Sidebar.squeeze-guard.test.ts').read_text()
imports = '\n'.join(l for l in (root / 'main.tsx').read_text().splitlines() if ".css'" in l)
props = guard[guard.index('const noop'):guard.index('function renderSidebarDom')]
entry = root / 'squeeze-review.tsx'
if Path('../.git').exists() or entry.exists() or Path('squeeze-review.html').exists() or Path('review-output').exists():
    raise FileExistsError('use a fresh temporary checkout')
entry.write_text(imports + """
import './i18n'
import React, { createElement, useState } from 'react'
import {createRoot} from 'react-dom/client'
import {registerSlot} from './slots/slot-registry'
import {useChatStore} from './store/chat-store'
import {Sidebar} from './components/chat/Sidebar'
import {DocumentWritingProvider} from './components/document-writing/DocumentWritingContext'
import {DocumentWritingView} from './components/document-writing/DocumentWritingView'
const disposers = []
""" + props + """
const query = new URLSearchParams(location.search)
registerSyntheticPluginPages(Number(query.get('count')))
useChatStore.setState({ workspaceRoot:'', clawChannels: [], unreadThreadIds: {}, busy:false })
function Review() {
  const [view, setView] = useState('chat')
  return <DocumentWritingProvider>
    <div style={{display:'flex',height:'100vh'}}>
      <div id="workbench-projects-pane" className="min-h-0 shrink-0" style={{width:Number(query.get('width'))}}>
        <Sidebar {...makeSidebarProps(view)} onDocumentWritingOpen={()=>setView('documentWriting')} />
      </div>
      {view==='documentWriting' && <DocumentWritingView />}
    </div>
  </DocumentWritingProvider>
}
createRoot(document.getElementById('root')).render(<Review />)
""")
Path('squeeze-review.html').write_text('<!DOCTYPE html><html lang="zh"><meta charset="utf-8"><body><div id="root"></div><script type="module" src="/src/renderer/src/squeeze-review.tsx"></script></body></html>')
subprocess.run(['node','--input-type=module','-e',"""
import {build} from 'vite'
import react from '@vitejs/plugin-react'
import {resolve} from 'node:path'
await build({configFile:false,logLevel:'error',publicDir:false,plugins:[react()],
  resolve:{alias:{'@shared':resolve('src/shared'),'@renderer':resolve('src/renderer/src')}},
  build:{outDir:'review-output',rollupOptions:{input:resolve('squeeze-review.html')}}
})
"""], check=True)
out = Path('review-output').resolve()
def local(route):
    path = route.request.url
    if not path.startswith('http://127.0.0.1/'):
        route.abort()
        return
    item = (out/path.split('?',1)[0].split('/',3)[3]).resolve()
    if item.is_relative_to(out) and item.is_file():
        route.fulfill(path=item)
    else:
        route.abort()

with sync_playwright() as pw:
    browser = pw.chromium.launch(headless=True, executable_path='/usr/bin/chromium')
    print('Linux Chromium', browser.version, 'real components, built-in templates, synthetic sidebar slots, no Electron or external network')
    for count,width,height,start in [
        (24,256,800,800), (24,256,640,800), (24,256,400,800),
        (24,224,400,800), (24,384,400,800), (6,256,400,800),
        (24,224,640,640), (24,256,640,640), (24,384,640,640)
    ]:
        page = browser.new_page(viewport={'width':1366,'height':start})
        errors=[]
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.set_default_timeout(5000)
        page.route('**/*', local)
        page.goto(f'http://127.0.0.1/squeeze-review.html?count={count}&width={width}')
        try:
            page.locator('aside summary').filter(has_text='全部应用').click()
            page.locator('aside details').get_by_text('文书写作',exact=True).click()
            card = page.locator('aside button[title="民事起诉状"]')
            card.wait_for(state='visible')
            if page.locator('h2').filter(has_text='民事起诉状').count() or page.locator('.document-writing-fields').count():
                raise ValueError('template already selected')
            page.set_viewport_size({'width':1366,'height':height})
            state = card.evaluate("""b=>{
              const r=b.getBoundingClientRect(), g=b.closest('.grid').parentElement.getBoundingClientRect()
              const d=b.closest('aside').querySelector('details'), t=d.parentElement
              return {open:d.open,topArea:t.clientHeight,topScroll:t.scrollHeight,grid:b.closest('.grid').getBoundingClientRect().height,scrollBox:g.height,card:r.height,
                cardTop:r.top,cardBottom:r.bottom, center:b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}
            }""")
            print(f'start={start} rows={count} width={width} height={height}',state,flush=True)
            if not (state['open'] and state['grid']>0 and state['scrollBox']>0 and state['card']>=60 and state['cardTop']>=0 and state['cardBottom']<=height and state['center']):
                raise ValueError('card unusable')
            card.click()
            page.locator('h2').filter(has_text='民事起诉状').wait_for()
            page.locator('.document-writing-fields').wait_for()
            if not page.locator('aside details').evaluate('d=>d.open'):
                raise ValueError('disclosure closed')
            print('pointer click, heading and field panel verified',flush=True)
            if errors:
                raise ValueError('browser errors')
        finally:
            if errors:
                print(errors[:3])
            page.close()
    browser.close()
