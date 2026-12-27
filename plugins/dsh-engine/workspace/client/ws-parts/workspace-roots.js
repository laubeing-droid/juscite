import { h, Fragment, useState, useEffect, wsRequest } from './api.js'

const mkField = (label, value, setValue, extra = {}) =>
  h('label', { style: { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 } }, label,
    h('input', { value, onChange: e => setValue(e.target.value), style: { font: 'inherit', padding: '6px 8px' }, ...extra }))

function RootsWatchAndDelete({ btn, run, setNotice }) {
  const [watchRoot, setWatchRoot] = useState(''), [watchEvents, setWatchEvents] = useState([]), [ackedItems, setAckedItems] = useState({})
  const [resourceId, setResourceId] = useState(''), [hardDeleteCheck, setHardDeleteCheck] = useState(null), [deleteNotice, setDeleteNotice] = useState('')
  const [scanCaseRoot, setScanCaseRoot] = useState(''), [scanSubpath, setScanSubpath] = useState(''), [scanResult, setScanResult] = useState(null)
  const refreshEvents = async () => { if (!watchRoot) return; setWatchEvents((await wsRequest('/watch/events?since=0&root=' + encodeURIComponent(watchRoot))).events || []) }
  return h(Fragment, null,
    h('hr', null), h('h3', null, '文件夹监视与 ACK 对账'),
    mkField('已绑定根/案件目录', watchRoot, setWatchRoot, { placeholder: '监视目录绝对路径', 'aria-label': '监视目录' }),
    h('div', { style: { display: 'flex', gap: 6, marginTop: 4 } },
      btn('启动监视（先对账）', () => void run(async () => { await wsRequest('/watch/start', { root: watchRoot }); await refreshEvents() }, '监视已启动：监听 add/change/unlink，2 秒防抖合并')),
      btn('停止监视', () => void run(async () => { await wsRequest('/watch/stop', { root: watchRoot }); setWatchEvents([]) }, '已停止；不再采旧根')),
      btn('刷新差异', () => void run(() => refreshEvents(), ''))),
    watchEvents.length === 0 ? h('p', { className: 'juscite-home-muted' }, '暂无差异事件') : h('ul', { 'aria-label': '监视差异列表' }, watchEvents.map(ev => h('li', { key: ev.seq },
      h('label', null, h('input', { type: 'checkbox', checked: !!ackedItems[ev.fid + '|' + ev.revision], disabled: ev.acked, onChange: () => setAckedItems(p => ({ ...p, [ev.fid + '|' + ev.revision]: !p[ev.fid + '|' + ev.revision] })) }),
        ' ' + ev.change + ' · ' + ev.path + ' · fid ' + ev.fid + ' · revision ' + ev.revision + (ev.acked ? ' · 已确认' : ' · 未读') + (ev.change === 'changed' ? ' · 旧 OCR/抽取任务已标 stale' : ''))))),
    watchEvents.length > 0 && btn('ACK 勾选项', () => void run(async () => {
      const items = Object.entries(ackedItems).filter(([, c]) => c).map(([k]) => { const [fid, rev] = k.split('|'); return { fid, revision: Number(rev) } })
      await wsRequest('/watch/ack', { root: watchRoot, items }); setAckedItems({}); await refreshEvents()
    }, 'ACK 只确认勾选的 FID/revision；后到变化保持未读')),
    h('hr', null), h('h3', null, '硬删除资格'),
    mkField('资源/材料 ID', resourceId, setResourceId, { placeholder: 'materialId 或资源 ID', 'aria-label': '硬删资源 ID' }),
    h('div', { style: { display: 'flex', gap: 6, marginTop: 4 } },
      btn('检查六路引用', () => void run(async () => setHardDeleteCheck(await wsRequest('/resources/hard-delete/check', { resourceId })), '')),
      hardDeleteCheck?.deletable && btn('确认硬删', () => void run(async () => { try { await wsRequest('/resources/hard-delete', { resourceId, confirm: true }); setDeleteNotice('已硬删除无引用临时材料'); setHardDeleteCheck(null) } catch (f) { setDeleteNotice(f.message) } }, '')),
      btn('移入回收（软删）', () => void run(async () => { try { const v = await wsRequest('/resources/recycle', { resourceId }); setDeleteNotice('已移入回收，原字节保留' + ((v.references || []).length ? '（引用 ' + v.references.length + ' 处）' : '')) } catch (f) { setDeleteNotice(f.message) } }, ''))),
    hardDeleteCheck && h('div', { 'aria-label': '硬删引用位置列表' },
      h('p', { role: hardDeleteCheck.deletable ? 'status' : 'alert' }, hardDeleteCheck.deletable ? '无引用：可硬删（仅无引用 pending 临时材料）' : '存在引用：只可移入回收，列出使用位置'),
      (hardDeleteCheck.references || []).map((ref, i) => h('button', { type: 'button', key: i, className: 'juscite-home-button', title: '使用位置', style: { marginRight: 6, marginBottom: 4 }, onClick: () => setNotice('使用位置：' + ref.owner + '/' + ref.table + '#' + ref.id) }, ref.owner + '/' + ref.table + '#' + ref.id))),
    deleteNotice && h('p', { role: 'status', className: 'juscite-home-muted' }, deleteNotice),
    h('hr', null), h('h3', null, '电子数据目录扫描'),
    mkField('案件根目录', scanCaseRoot, setScanCaseRoot, { placeholder: '案件根目录绝对路径', 'aria-label': '电子源案件根目录' }),
    mkField('子目录（可选）', scanSubpath, setScanSubpath, { placeholder: '相对子目录', 'aria-label': '电子源子目录' }),
    btn('扫描并登记', () => void run(async () => { setScanResult(await wsRequest('/electronic/scan', { caseRoot: scanCaseRoot, subpath: scanSubpath })) }, '扫描只读：原件 bytes 不变')),
    scanResult && h('section', { 'aria-label': '电子源扫描结果' },
      h('p', null, '共 ' + scanResult.counts.total + ' · 已解析 ' + scanResult.counts.parsed + ' · 不支持 ' + scanResult.counts.unsupported + ' · 失败 ' + scanResult.counts.failed),
      h('ul', null, (scanResult.sources || []).map(r => h('li', { key: r.path, style: { opacity: r.parse === 'unsupported' ? 0.55 : 1 } }, r.path + ' · ' + (r.format || '') + ' · ' + r.status + '/' + r.parse + (r.status === 'parsed' ? ' · ' + (r.rowCount ?? 0) + ' 行' : '') + (r.error ? ' · ' + r.error : ''))))))
}

export function WorkspaceRootsPanel() {
  const [roots, setRoots] = useState(null), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
  const [registerRoot, setRegisterRoot] = useState(''), [scanPath, setScanPath] = useState(''), [discovered, setDiscovered] = useState(null)
  const [relocateTarget, setRelocateTarget] = useState(''), [relocateNew, setRelocateNew] = useState(''), [relocatePreview, setRelocatePreview] = useState(null), [relocateResult, setRelocateResult] = useState(null)
  const loadRoots = async scan => {
    setBusy(true); setError('')
    try { const v = await wsRequest('/roots' + (scan ? '?scan=' + encodeURIComponent(scan) : '')); setRoots(v); if (scan) setDiscovered(v) }
    catch (f) { setError(f.message) } finally { setBusy(false) }
  }
  useEffect(() => { void loadRoots('') }, [])
  const run = async (op, message) => {
    setBusy(true); setError(''); setNotice('')
    try { const v = await op(); if (message) setNotice(message); return v }
    catch (f) { setError(f.message + (f.partial ? '（PARTIAL：' + JSON.stringify(f.partial) + '）' : '')); return null }
    finally { setBusy(false) }
  }
  const btn = (text, onClick, extra = {}) => h('button', { type: 'button', className: 'juscite-home-button', disabled: busy, onClick, ...extra }, text)
  const rowsOf = (title, rows, empty) => h('section', { 'aria-label': title, style: { marginTop: 10 } }, h('h3', null, title),
    rows.length === 0 ? h('p', { className: 'juscite-home-muted' }, empty) : h('ul', null, rows.map((row, i) => h('li', { key: row.workspaceId + ':' + i, style: { marginBottom: 6 } },
      h('strong', null, row.label || row.name || row.workspaceId), ' · ', h('code', null, row.workspaceId), ' · ', row.root || row.path, row.status ? h('span', null, ' · ', row.status) : null,
      row.workspaceId && h('span', null, row.active ? h('span', null, '（当前）') : btn('切换到此根', () => void run(async () => { await wsRequest('/roots/switch', { workspaceId: row.workspaceId }); await loadRoots('') }, '已切换活动工作区；线程与材料 ID 保留')),
        ' ', btn('重定位', () => { setRelocateTarget(row.workspaceId); setRelocateNew(''); setRelocatePreview(null); setRelocateResult(null) }),
        row.active ? null : btn('移除登记', () => void run(async () => { await wsRequest('/roots/remove', { workspaceId: row.workspaceId }); await loadRoots('') }, '已取消登记，未删除任何文件')))))))
  return h('section', { className: 'juscite-home-card', 'aria-label': '工作区与电子源', 'data-workspace-roots': '' },
    h('header', { className: 'juscite-home-row' }, h('h2', null, '工作区与电子源')),
    h('p', { className: 'juscite-home-muted' }, '多文件夹工作区：登记根、扫描发现、切换、重定位、失联检测、文件夹监视对账、硬删资格与电子数据扫描登记。切换只改活动根与范围，不改线程/材料 ID；移除登记不删除文件。'),
    error && h('p', { role: 'alert', className: 'juscite-home-error' }, error), notice && h('p', { role: 'status', className: 'juscite-home-muted' }, notice),
    h('div', { style: { display: 'grid', gap: 6, marginTop: 8 } },
      mkField('登记工作区根（绝对目录）', registerRoot, setRegisterRoot, { placeholder: '本机目录路径', 'aria-label': '登记工作区根' }),
      btn('登记根', () => void run(async () => { await wsRequest('/roots/register', { root: registerRoot }); await loadRoots('') }, '已登记根（只写根注册表，0 数据库写入）')),
      mkField('扫描用户选择的根 / 文件', scanPath, setScanPath, { placeholder: '本机目录或文件路径', 'aria-label': '扫描根路径' }),
      btn('扫描发现', () => void run(() => loadRoots(scanPath), '发现只读：点击才切换，未选择不改变当前案件/对话'))),
    rowsOf('已登记', roots?.registered || [], '尚未登记任何工作区根'),
    rowsOf('失联', roots?.missing || [], '无失联根'),
    rowsOf('已发现', discovered?.discovered || roots?.discovered || [], '未发现工作区标记（workspace.json）'),
    discovered?.warnings?.length > 0 && h('section', { 'aria-label': '扫描告警' }, h('h3', null, '扫描告警（不可读/根外链接）'), h('ul', null, discovered.warnings.map((w, i) => h('li', { key: i }, (w.path || '') + '：' + (w.message || w.code || '不可读'))))),
    discovered?.candidates?.length > 0 && h('section', { 'aria-label': '导入候选' }, h('h3', null, '可导入候选（.iwe 不自动当工作区）'), h('ul', null, discovered.candidates.map((r, i) => h('li', { key: i }, r.path)))),
    relocateTarget && h('section', { 'aria-label': '重定位对话框', style: { marginTop: 12 } }, h('h3', null, '重定位：' + relocateTarget),
      mkField('新已存在目录', relocateNew, setRelocateNew, { placeholder: '新根绝对路径', 'aria-label': '重定位新目录' }),
      h('div', { style: { display: 'flex', gap: 6, marginTop: 4 } },
        btn('预览匹配/歧义/丢失', () => void run(async () => { setRelocatePreview(await wsRequest('/roots/relocate', { workspaceId: relocateTarget, newRoot: relocateNew })); setRelocateResult(null) }, '预览完成；确认前不改根绑定')),
        relocatePreview && btn('确认重定位提交', () => void run(async () => { try { setRelocateResult(await wsRequest('/roots/relocate', { workspaceId: relocateTarget, newRoot: relocateNew, confirm: true })); await loadRoots('') } catch (f) { setRelocateResult({ ok: false, partial: f.partial, error: f.message }) } }, '已提交重定位')),
        btn('取消重定位', () => { setRelocateTarget(''); setRelocatePreview(null); setRelocateResult(null) })),
      relocatePreview && h('div', { 'aria-label': '重定位预览结果' },
        h('p', null, '精确匹配 ' + (relocatePreview.matches || []).length + ' · 同名歧义 ' + (relocatePreview.ambiguous || []).length + ' · 候选 ' + (relocatePreview.candidates || []).length + ' · 丢失 ' + (relocatePreview.missing || []).length),
        (relocatePreview.ambiguous || []).length > 0 && h('p', { role: 'alert' }, '同名歧义不自动认：' + relocatePreview.ambiguous.map(r => r.basename + '（' + (r.candidates || []).join('、') + '）').join('；')),
        (relocatePreview.missing || []).length > 0 && h('p', { role: 'alert' }, '丢失项不自动恢复：' + relocatePreview.missing.map(r => r.rel || r.path).join('、'))),
      relocateResult && h('p', { role: relocateResult.ok === false ? 'alert' : 'status', className: relocateResult.ok === false ? 'juscite-home-error' : 'juscite-home-muted' },
        relocateResult.ok === false ? ('重定位失败，已回滚原根/路径：' + relocateResult.error) : ('重定位完成：更新案件 ' + relocateResult.updatedCases + ' · 文件 ' + relocateResult.updatedFiles + ' · ID/引用不变' + (relocateResult.partial ? ' · PARTIAL 可重试：' + JSON.stringify(relocateResult.partial) : '')))),
    h(RootsWatchAndDelete, { btn, run, setNotice }))
}
