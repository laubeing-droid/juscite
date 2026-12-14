// Both capture surfaces live in the same workspace client factory.
let owner
export function installVoiceLifecycle(cancel,timeout=180000,{blur='blur',visibility='visibilitychange'}={}){
  if(owner||document.hidden)return null
  const hidden=()=>{if(document.hidden)cancel()}
  const events=[blur,'pagehide','beforeunload','popstate','hashchange']
  const timer=setTimeout(cancel,timeout)
  const release=()=>{
    if(owner!==release)return
    owner=undefined
    clearTimeout(timer)
    for(const event of events)window.removeEventListener(event,cancel)
    document.removeEventListener(visibility,hidden)
    window.navigation?.removeEventListener('navigate',cancel)
  }
  owner=release
  for(const event of events)window.addEventListener(event,cancel)
  document.addEventListener(visibility,hidden)
  window.navigation?.addEventListener('navigate',cancel)
  return release
}
