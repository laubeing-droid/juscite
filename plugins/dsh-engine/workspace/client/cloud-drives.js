import { createElement as h, useState, useRef, useEffect } from 'react'

const row = { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBlock: 8 }
const line = (...children) => h('div', { style: row }, ...children)
const button = (text, onClick, disabled = false) => h('button', { type: 'button', onClick, disabled }, text)
const field = (label, value, onChange, placeholder = '') => h('label', null, label, ' ',
  h('input', { type: 'text', value, placeholder, onChange: e => onChange(e.target.value) }))
const notice = text => text && h('p', { role: 'status' }, text)

async function apiRequest(path, input, signal) {
  const res = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(
    '/v1/dsh/plugin-api/api/juscite-workspace/' + path,
    input === undefined ? 'GET' : 'POST',
    input === undefined ? undefined : JSON.stringify(input),
    signal,
  )
  const data = JSON.parse(res.body)
  if (!res.ok) throw Error(data.error || '请求失败')
  return data.data
}

function LocalFolderImportPanel({ caseId }) {
  const [files, setFiles] = useState([])
  const [results, setResults] = useState([])
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const abortRef = useRef(null)

  function onSelectDir(e) {
    const picked = Array.from(e.target.files || []).map(f => ({
      file: f,
      relPath: f.webkitRelativePath || f.name,
      name: f.name,
      size: f.size,
    }))
    setFiles(picked)
    setResults([])
    setMsg(`已选择 ${picked.length} 个本地文件（零供应商请求）`)
  }

  async function startImport() {
    if (!caseId) { setMsg('请先选择目标案件 ID'); return }
    const ctrl = new AbortController()
    abortRef.current = ctrl
    setBusy(true)
    const out = []
    try {
      for (const item of files) {
        if (ctrl.signal.aborted) {
          out.push({ relPath: item.relPath, status: 'cancelled', reason: 'cancelled' })
          continue
        }
        if (item.size === 0) {
          out.push({ relPath: item.relPath, status: 'failed', reason: 'zero_byte_file' })
          continue
        }
        try {
          const text = await item.file.text()
          if (ctrl.signal.aborted) {
            out.push({ relPath: item.relPath, status: 'cancelled', reason: 'cancelled' })
            continue
          }
          await apiRequest('intake/document-text', { relPath: item.relPath, text, size: item.size }, ctrl.signal)
          const res = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(
            '/v1/dsh/plugin-api/api/juscite-cases/evidence',
            'POST',
            JSON.stringify({ caseId, title: item.relPath, relPath: item.relPath, size: item.size, source: 'local-folder' }),
            ctrl.signal,
          )
          const payload = JSON.parse(res.body || '{}')
          if (!res.ok) throw Error(payload.error || 'evidence_register_failed')
          out.push({ relPath: item.relPath, status: 'ok', materialId: payload.data?.id || payload.id || '' })
        } catch (err) {
          const code = ctrl.signal.aborted ? 'cancelled' : (err?.message || 'read_error')
          out.push({ relPath: item.relPath, status: ctrl.signal.aborted ? 'cancelled' : 'failed', reason: code })
        }
      }
      setResults(out)
      setMsg(ctrl.signal.aborted ? '已取消：未提交文件未落库' : '本机目录导入完成')
    } finally {
      abortRef.current = null
      setBusy(false)
    }
  }

  return h('section', { style: { borderTop: '1px solid #8885', paddingBlock: 10 } },
    h('h4', null, '从本机目录导入（无云兜底 · 零供应商请求）'),
    line(
      h('input', { type: 'file', webkitdirectory: '', directory: '', multiple: true, onChange: onSelectDir, disabled: busy }),
      button('开始逐件导入', startImport, busy || !files.length),
      button('取消导入', () => abortRef.current?.abort(), !busy),
    ),
    notice(msg),
    files.length > 0 && h('ul', null, ...files.map(f => h('li', { key: f.relPath }, `${f.relPath} (${f.size} B)`))),
    results.length > 0 && h('ul', null, ...results.map(r => h('li', { key: r.relPath },
      `${r.relPath}: ${r.status}${r.materialId ? ' · ' + r.materialId : ''}${r.reason ? ' · ' + r.reason : ''}`))))
}

export function CloudDrivesPanel({ caseId: initialCaseId = '' }) {
  const [accounts, setAccounts] = useState([])
  const [selectedAccount, setSelectedAccount] = useState('')
  const [caseId, setCaseId] = useState(initialCaseId)
  const [query, setQuery] = useState('')
  const [files, setFiles] = useState([])
  const [selectedIds, setSelectedIds] = useState([])
  const [localRoot, setLocalRoot] = useState('')
  const [remoteRoot, setRemoteRoot] = useState('root')
  const [direction, setDirection] = useState('bidirectional')
  const [conflictPolicy, setConflictPolicy] = useState('keep_both')
  const [syncPlan, setSyncPlan] = useState(null)
  const [syncResult, setSyncResult] = useState(null)
  const [googleTools, setGoogleTools] = useState([])
  const [statusMsg, setStatusMsg] = useState('')
  const [busy, setBusy] = useState(false)

  async function refreshAll() {
    try {
      const [accs, tools] = await Promise.all([
        apiRequest('cloud/accounts'),
        apiRequest('google/tools').catch(() => []),
      ])
      setAccounts(accs || [])
      setGoogleTools(tools || [])
      setStatusMsg('')
    } catch (e) { setStatusMsg(e.message) }
  }

  useEffect(() => { refreshAll() }, [])

  async function browse() {
    if (!selectedAccount) return
    setBusy(true)
    try {
      const res = await apiRequest(`cloud/list?accountId=${encodeURIComponent(selectedAccount)}&query=${encodeURIComponent(query)}`)
      setFiles(res.files || [])
      setStatusMsg(res.hasMore ? '已加载当前页（仍有下一页）' : `共 ${res.files?.length || 0} 项`)
    } catch (e) { setStatusMsg(e.message) }
    finally { setBusy(false) }
  }

  async function importSelected() {
    if (!selectedAccount || !caseId || !selectedIds.length) return
    setBusy(true)
    try {
      const chosen = files.filter(f => selectedIds.includes(f.id))
      const job = await apiRequest('cloud/import', { accountId: selectedAccount, caseId, files: chosen })
      setStatusMsg(`导入完成：${job.status}（${job.items.filter(i => i.status === 'ok').length}/${job.items.length}）`)
      setSelectedIds([])
    } catch (e) { setStatusMsg(e.message) }
    finally { setBusy(false) }
  }

  async function generatePlan() {
    if (!selectedAccount || !localRoot) return
    setBusy(true)
    try {
      const plan = await apiRequest('cloud/sync/plan', { accountId: selectedAccount, localRoot, remoteRoot, direction, conflictPolicy })
      setSyncPlan(plan)
      setSyncResult(null)
    } catch (e) { setStatusMsg(e.message) }
    finally { setBusy(false) }
  }

  async function runSync() {
    if (!syncPlan) return
    setBusy(true)
    try {
      const res = await apiRequest('cloud/sync/execute', { planId: syncPlan.id, direction, conflictPolicy })
      setSyncResult(res)
      setStatusMsg(`同步状态：${res.status}`)
    } catch (e) { setStatusMsg(e.message) }
    finally { setBusy(false) }
  }

  const activeAccount = accounts.find(a => a.id === selectedAccount)

  return h('section', { style: { borderTop: '1px solid #8885', paddingBlock: 12, marginTop: 12 } },
    line(h('h3', null, '云盘与外部协作'), button('刷新云盘状态', refreshAll, busy)),
    notice(statusMsg),
    line(
      field('导入案卷编号', caseId, setCaseId, 'case-id'),
      h('label', null, '云盘账号 ', h('select', { value: selectedAccount, onChange: e => setSelectedAccount(e.target.value) },
        h('option', { value: '' }, '— 选择已连接账号 —'),
        ...accounts.map(a => h('option', { key: a.id, value: a.id },
          `${a.provider}${a.provider === 'dropbox' ? '（仅导入）' : ''} · ${a.accountLabel || a.id} · ${a.enabled ? '已连接' : '已断开'}`)))),
    ),
    activeAccount && activeAccount.provider === 'dropbox' && notice('Dropbox 仅支持导入（无上传/双向同步实现）。'),
    line(field('搜索文件名', query, setQuery), button('浏览 / 搜索', browse, busy || !selectedAccount),
      button('导入选中项', importSelected, busy || !selectedIds.length || !caseId)),
    files.length > 0 && h('ul', null, ...files.map(f => h('li', { key: f.id },
      h('label', null,
        h('input', {
          type: 'checkbox',
          checked: selectedIds.includes(f.id),
          onChange: e => setSelectedIds(prev => e.target.checked ? [...prev, f.id] : prev.filter(x => x !== f.id)),
        }),
        ` ${f.name} (${f.version || 'v?'})`)))),
    h('h4', null, '双向同步（Google Drive / OneDrive）'),
    line(
      field('本机目录', localRoot, setLocalRoot),
      field('远端根', remoteRoot, setRemoteRoot),
      h('select', { value: direction, onChange: e => setDirection(e.target.value) },
        h('option', { value: 'bidirectional' }, '双向'),
        h('option', { value: 'pull' }, '仅拉取'),
        h('option', { value: 'push' }, '仅推送')),
      h('select', { value: conflictPolicy, onChange: e => setConflictPolicy(e.target.value) },
        h('option', { value: 'keep_both' }, '保留双份（不静默覆盖）'),
        h('option', { value: 'manual' }, '人工处理')),
      button('生成差异清单', generatePlan, busy || !selectedAccount || activeAccount?.provider === 'dropbox'),
      button('执行整批同步', runSync, busy || !syncPlan),
    ),
    syncPlan && h('pre', null, JSON.stringify(syncPlan.diff, null, 2)),
    syncResult && h('pre', null, JSON.stringify(syncResult, null, 2)),
    h('h4', null, 'Google 协作工具（Drive / Gmail / Calendar）'),
    notice(googleTools.length ? `已启用工具：${googleTools.map(t => t.name).join(', ')}` : '未连接 Google 协作工具（需配置 OAuth 客户端并授权；写操作均需人工审批确认）。'),
    h(LocalFolderImportPanel, { caseId }))
}
