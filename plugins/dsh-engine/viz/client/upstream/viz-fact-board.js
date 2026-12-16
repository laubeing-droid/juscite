/* P13-W182：案件看板宿主包装——把 V8 单文件页面装进无同源权限的沙箱 iframe，
 * 只接收页面 saveFile 发来的 viz-fact-board-save 消息并转交 api.save。
 * 不解析、不改写 iframe 里的页面内容。 */
export function mountFactBoard(host, api) {
  const frame = document.createElement('iframe')
  frame.sandbox = 'allow-scripts allow-downloads allow-modals'
  frame.title = '案件看板'
  frame.style.width = '100%'
  frame.style.height = '100%'
  frame.style.border = 'none'
  host.appendChild(frame)
  const onMessage = event => {
    if (event.source !== frame.contentWindow || !event.data || event.data.type !== 'viz-fact-board-save') return
    const { filename, text, mime } = event.data
    api.save(String(filename), String(text), String(mime || ''))
  }
  window.addEventListener('message', onMessage)
  return {
    load(html) { frame.srcdoc = html },
    destroy() { window.removeEventListener('message', onMessage); frame.remove() },
  }
}
