import { h, Fragment, useState, useEffect, useRef, homeRequest } from './api.js'

const BACKUP_MESSAGES = {
  backup_busy: '已有备份或维护作业正在进行，请等待完成。', backup_schema_upgrade_required: '此归档由较新版本生成，请更新程序后再恢复。',
  backup_schema_unsupported: '此归档的数据版本尚不兼容，未执行恢复。', backup_plan_invalid: '恢复计划已失效，请重新选择归档并校验。',
  backup_job_not_found: '未找到此作业，请重新导出或校验。', backup_cancelled: '作业已取消。',
  backup_recovery_required: '上次维护尚未结束，业务服务保持停止，请使用维护恢复入口。',
  backup_rollback_failed: '恢复与自动回滚均未完成。业务服务保持停止，回滚点保留；请按维护记录恢复。',
  backup_restore_failed_rolled_back: '本次恢复失败，已自动回滚并重启服务。请重新登录后核对资料。',
  backup_owner_unavailable: '本机备份服务尚未就绪，请稍后重试。',
  access_login_required: '请先重新登录后再操作。', access_step_up_required: '此操作需要重新验证身份。',
}
const MAINTENANCE_LABELS = {
  idle: '本机备份服务已就绪', restoring: '正在停机恢复资料', recovering: '正在处理未完成的维护',
  restarting: '正在重新启动业务服务', recovery_required: '维护尚未结束，业务服务保持停止',
  completed: '本轮维护已完成', failed: '本轮维护未完成', unavailable: '此桌面版本的备份维护入口尚不可用',
}
const SYNC_STAGES = {
  full: '全量同步', up: '上行推送', down: '下行拉取', retry: '重试中', conflict: '冲突待决',
  stopped: '已停止', idle: '空闲', partial: '部分待同步', waiting: '等待释放', unavailable: '未配置云端',
}
const JOB_LABELS = { running: '进行中', completed: '已完成', cancelled: '已取消', failed: '未完成', interrupted: '已中断' }
const SCOPED_EXPORT_KEYS = [['persons', '人员'], ['cases', '事项'], ['chats', '聊天'], ['docs', '文书'], ['matrices', '矩阵'], ['memory', '记忆']]

async function backupAction(payload) {
  if (typeof window.dsGui.backupAction !== 'function') throw Object.assign(new Error('请使用具备本机备份维护入口的桌面版本。'), { code: 'backup_owner_unavailable' })
  const reply = await window.dsGui.backupAction(payload)
  if (!reply?.ok || reply.result?.ok === false) {
    const code = reply?.code || reply?.result?.code || 'backup_operation_failed'
    throw Object.assign(new Error(BACKUP_MESSAGES[code] || '操作未完成，错误代码：' + code), { code, details: reply?.details })
  }
  return reply.result
}

function BackupSettings({ button, directory, chooseDirectory, job, restore }) {
  const [exit, setExit] = useState({}), [dav, setDav] = useState({}), [items, setItems] = useState([]), [busy, setBusy] = useState(false), [message, setMessage] = useState('')
  const req = (path, body) => homeRequest('juscite-workspace/backup/' + path, body)
  const refresh = async () => { setExit(await req('exit-config')); setDav(await req('sync/config')) }
  useEffect(() => { refresh().catch(() => setMessage('请使用本机所有者账号登录后设置。')) }, [])
  const act = (path, body) => async () => {
    setBusy(true); setMessage('处理中…')
    try {
      const r = await req(path, body)
      if (r.archivePath) restore(r.archivePath)
      if (path === 'sync/config') setItems([])
      if (r.items) setItems(r.items)
      await refresh()
      setMessage(r.archivePath ? '归档已下载，请在上方校验后再确认恢复。' : '操作完成')
    } catch (e) { setMessage(e.message) } finally { setBusy(false) }
  }
  const field = (k, l, type = 'text') => h('label', null, l, h('input', { type, value: dav[k] || '', disabled: busy, autoComplete: 'off', onChange: e => setDav({ ...dav, dirty: true, [k]: e.target.value }) }))
  const ready = dav.state === 'ready' && !busy && !dav.dirty
  const upload = job?.operation === 'export' && job.status === 'completed' ? job.id : exit.last?.completed ? exit.last.job : null
  return h('section', { className: 'juscite-backup-card' },
    h('h2', null, '退出时自动备份 · ' + (exit.enabled ? '已启用' : '关闭')), h('p', null, exit.dir || '仅在本机保存，不自动上传。'),
    button('选择备份目录', chooseDirectory, { disabled: busy }), directory && h('p', null, '待保存目录 · ' + directory),
    button('启用并保存目录', act('exit-config', { enabled: true, dir: directory }), { disabled: busy || !directory }),
    exit.enabled && button('关闭退出备份', act('exit-config', { enabled: false }), { disabled: busy }),
    exit.last && h('p', null, '上次退出 · ' + exit.last.at + ' · ' + (exit.last.completed ? '完成' : exit.last.error)),
    h('h2', null, 'WebDAV · ' + ({ disabled: '已关闭', ready: '凭据已保存', missing: '凭据缺失', unavailable: '凭据不可用' }[dav.state] || '未知')),
    h('p', null, '手动上传会把完整归档发送到已保存的服务，请核对目标并确认已获授权。上次同步 · ' + (dav.lastSync || '暂无')),
    h('div', { className: 'juscite-backup-row' }, field('endpoint', 'HTTPS 地址'), field('directory', '目录'), field('username', '用户名'), field('password', '密码', 'password')),
    button('启用并保存 WebDAV', act('sync/config', { ...dav, enabled: true }), { disabled: busy }),
    dav.enabled && button('关闭并清除凭据', act('sync/config', { enabled: false }), { disabled: busy }),
    button('上传最近已完成的备份', act('sync/upload', { job: upload }), { disabled: !ready || !upload }),
    button('列出远端归档', act('sync/list', {}), { disabled: !ready }),
    button('取消同步', () => req('sync/cancel', {}).catch(e => setMessage(e.message)), { disabled: !busy && !dav.busy }),
    items.map(key => h('p', { key }, key, button('下载以恢复', act('sync/download', { key }), { disabled: !ready }))),
    h('p', { role: 'status' }, message))
}

function AccountLifecycleCard({ button }) {
  const [scope, setScope] = useState({ persons: true, cases: true, chats: true, docs: true, matrices: true, memory: true })
  const [manifest, setManifest] = useState(null), [preview, setPreview] = useState(null), [cleanupResult, setCleanupResult] = useState(null)
  const [confirmText, setConfirmText] = useState(''), [statusMsg, setStatusMsg] = useState(''), [busy, setBusy] = useState(false)
  const runBusy = async (fn, errPrefix) => { setBusy(true); setStatusMsg(''); try { await fn() } catch (e) { setStatusMsg(errPrefix + e.message) } finally { setBusy(false) } }
  const runScopedExport = () => runBusy(async () => {
    const res = await homeRequest('juscite-workspace/backup/scoped-export', { scope, items: [] })
    setManifest(res.manifest || null)
    setStatusMsg('交付包状态：' + (res.status === 'partial' ? '部分完成（partial）' : res.status === 'queued' ? '已排队（未完成）' : res.status))
  }, '导出失败：')
  const runPreview = () => runBusy(async () => { setPreview(await homeRequest('juscite-workspace/account-data/preview', {})); setStatusMsg('已生成清理预览（未删除任何数据）') }, '预览失败：')
  const runSelfDestruct = () => {
    if (confirmText.trim() !== '注销本机账户') { setStatusMsg('请输入「注销本机账户」完成二次确认'); return }
    void runBusy(async () => { const res = await homeRequest('juscite-workspace/account-data/self-destruct', { confirmSelfDestruct: true, confirmScope: ['business', 'materials', 'connections', 'auth'] }); setCleanupResult(res); setStatusMsg('注销结果：' + res.status) }, '注销未完成：')
  }
  return h('section', { className: 'juscite-backup-card', 'data-p10-w05-lifecycle': '' },
    h('h2', null, '选择性法律交付包与本机注销'),
    h('div', { className: 'juscite-backup-row' }, SCOPED_EXPORT_KEYS.map(([k, l]) => h('label', { key: k, className: 'juscite-backup-consent' }, h('input', { type: 'checkbox', checked: !!scope[k], onChange: e => setScope(s => ({ ...s, [k]: e.target.checked })) }), l))),
    button('生成选择性交付包（legal_delivery）', runScopedExport, { disabled: busy }),
    manifest && h('div', { 'data-p10-w05-manifest': manifest.status },
      h('p', null, `manifest：${manifest.summary} · 状态：${manifest.status}（含缺件/无权必标 partial，绝不冒充系统全备份）`),
      Array.isArray(manifest.items) && manifest.items.length > 0 && h('table', { style: { width: '100%', fontSize: 12 } },
        h('thead', null, h('tr', null, ['ID', '类型', '状态', '原因'].map(t => h('th', { key: t, style: { textAlign: 'left' } }, t)))),
        h('tbody', null, manifest.items.map(it => h('tr', { key: it.id }, h('td', null, it.id), h('td', null, it.kind), h('td', null, it.status), h('td', null, it.reason || '—')))))),
    h('h2', { style: { marginTop: 14 } }, '注销本机账户（本人操作·可断点续跑）'),
    h('p', null, '先预览域计数，经 step-up 二次验证与明确确认后才按域清理；共享资料、备份归档与外部原文件保留不动；auth 最后退役。'),
    h('div', { className: 'juscite-backup-actions' }, button('预览清理范围', runPreview, { disabled: busy })),
    preview && h('div', { 'data-p10-w05-preview': '' },
      h('ul', null, (preview.domains || []).map(d => h('li', { key: d.domain }, `${d.domain}：${d.count} 项`))),
      h('label', null, '二次确认（输入「注销本机账户」）', h('input', { value: confirmText, onChange: e => setConfirmText(e.target.value), placeholder: '注销本机账户' })),
      button('确认注销本机账户', runSelfDestruct, { disabled: busy })),
    cleanupResult && h('div', { 'data-p10-w05-result': cleanupResult.status }, h('ul', null, (cleanupResult.domains || []).map(d => h('li', { key: d.domain }, `${d.domain}：${d.status}${d.error ? '（' + d.error + '）' : ''}`)))),
    statusMsg && h('p', { role: 'status' }, statusMsg))
}

function DataPortabilityCard({ button }) {
  const [allowPartial, setAllowPartial] = useState(false), [scope, setScope] = useState({ cases: true, documents: true, knowledge: true, conversations: true })
  const [zipPath, setZipPath] = useState(''), [preview, setPreview] = useState(null), [cleanupDomains, setCleanupDomains] = useState(['conversations']), [cleanupInfo, setCleanupInfo] = useState(null), [msg, setMsg] = useState('')
  const call = async (p, b) => { const r = await homeRequest('juscite-workspace/' + p, b); setMsg(''); return r }
  return h('section', { className: 'juscite-backup-card', 'data-p12-w15-portability': '' },
    h('h2', null, '材料 ZIP 导出'), h('p', null, '按材料 ID、文书 revision 与包内相对路径流式打包；默认任一必选件读取失败不发布完整包。'),
    h('label', { className: 'juscite-backup-consent' }, h('input', { type: 'checkbox', checked: allowPartial, onChange: e => setAllowPartial(e.target.checked) }), '允许缺件时导出 PARTIAL 包并附失败清单'),
    button('发起材料 ZIP 导出', () => call('export/materials', { items: [], allowPartial }).then(r => setMsg('材料导出作业：' + r.job), e => setMsg(e.message))),
    h('h2', null, '跨环境迁移（V2 / V3）'),
    h('div', { className: 'juscite-backup-row' }, ['cases', 'documents', 'knowledge', 'conversations'].map(k => h('label', { key: k, className: 'juscite-backup-consent' }, h('input', { type: 'checkbox', checked: !!scope[k], onChange: e => setScope(s => ({ ...s, [k]: e.target.checked })) }), { cases: '事项', documents: '文书', knowledge: '知识', conversations: '会话' }[k]))),
    button('导出 V3 迁移包', () => call('export/portable', { scope }).then(r => setMsg('迁移导出作业：' + r.job), e => setMsg(e.message))),
    h('label', null, '待导入迁移包 ZIP 路径', h('input', { value: zipPath, onChange: e => setZipPath(e.target.value), placeholder: '选择或粘贴本地 ZIP 绝对路径' })),
    h('div', { className: 'juscite-backup-actions' },
      button('校验并预览（prepare）', () => call('import/portable/prepare', { zipPath }).then(r => { setPreview(r); setMsg('已生成迁移预览') }, e => setMsg(e.message)), { disabled: !zipPath }),
      preview && button('确认导入（apply）', () => call('import/portable/apply', { jobId: preview.job }).then(r => setMsg('导入状态：' + r.status), e => setMsg(e.message)))),
    preview && h('p', null, '版本：V' + preview.version + '（' + preview.compatMode + '）· 新增 ' + (preview.summary?.create || 0) + ' · 幂等 ' + (preview.summary?.idempotent || 0) + ' · 冲突 ' + (preview.summary?.conflict || 0) + ' · 缺件 ' + (preview.summary?.missing || 0)),
    h('h2', null, '按域数据清理（备份先行，无云账户删除）'),
    h('div', { className: 'juscite-backup-row' }, [['conversations', '对话'], ['cases-projects', '案件/项目'], ['tabular', '表格产物'], ['memory', '记忆']].map(([k, l]) => h('label', { key: k, className: 'juscite-backup-consent' }, h('input', { type: 'checkbox', checked: cleanupDomains.includes(k), onChange: e => setCleanupDomains(p => e.target.checked ? [...p, k] : p.filter(x => x !== k)) }), l))),
    h('p', null, '排除范围：账户凭据、脱敏保险库、外部原件与未选数据域。清理前强制生成并验证可恢复归档。'),
    h('div', { className: 'juscite-backup-actions' },
      button('预览所选域', () => call('cleanup/preview', { domains: cleanupDomains }).then(r => setCleanupInfo(r), e => setMsg(e.message)), { disabled: !cleanupDomains.length }),
      cleanupInfo && button('确认备份后清理所选域', () => call('cleanup/execute', { domains: cleanupDomains, confirm: true }).then(r => setMsg('清理状态：' + r.status), e => setMsg(e.message)))),
    cleanupInfo && h('p', null, '待清理数量：' + (cleanupInfo.totals?.count || 0) + ' · 附件：' + (cleanupInfo.totals?.attachments || 0) + '（共享保留 ' + (cleanupInfo.totals?.sharedAttachments || 0) + '）'),
    msg && h('p', { role: 'status' }, msg))
}

export function DiskMaintenance() {
  const [items, setItems] = useState([]), [message, setMessage] = useState(''), [results, setResults] = useState({})
  const run = async id => {
    try {
      if (id) { const { item } = await homeRequest('juscite-workspace/maintenance/clean', { id }); setResults(prev => ({ ...prev, [id]: item })) }
      setItems((await homeRequest('juscite-workspace/maintenance')).items); setMessage('')
    } catch (e) { setMessage(e.message) }
  }
  return h('section', { className: 'juscite-home-card' }, h('h2', null, '磁盘维护'),
    h('button', { type: 'button', className: 'juscite-home-button', onClick: () => run() }, '测量缓存占用'),
    items.map(({ id, name, bytes, reason }) => h('p', { key: id }, name + ' · ' + (bytes === 'unknown' ? 'unknown · ' + reason : bytes + ' B'),
      h('button', { type: 'button', className: 'juscite-home-button', onClick: () => run(id) }, '清理此项'),
      results[id] && h('span', { style: { color: ({ cleaned: '#17804a', skipped: '#b27912', failed: '#ca403c' })[results[id].state] } }, results[id].state + ' ' + (results[id].reason || '')))),
    message && h('p', { role: 'status' }, message))
}

function WorkspaceSyncCard({ button }) {
  const [syncState, setSyncState] = useState(null), [rootId, setRootId] = useState(''), [profileId, setProfileId] = useState(''), [pathsText, setPathsText] = useState('')
  const [msg, setMsg] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const refresh = async () => { try { setSyncState(await homeRequest('juscite-workspace/sync/status')); setErr('') } catch (e) { setErr(e.message) } }
  useEffect(() => { void refresh() }, [])
  const runSync = async (path, body, okMsg, mapErr) => {
    setBusy(true); setErr(''); setMsg('')
    try { const res = await homeRequest('juscite-workspace/sync/' + path, body); setSyncState(res.status || res); setMsg(okMsg) }
    catch (e) { setErr(mapErr ? mapErr(e) : e.message) } finally { setBusy(false) }
  }
  const runStart = () => runSync('start', { rootId: rootId.trim() || undefined, remoteProfileId: profileId.trim() || undefined, paths: pathsText.split(/[\r\n,]+/).map(s => s.trim()).filter(Boolean) }, '同步已启动', e => e.code === 'sync_unavailable' ? '未配置云端工作空间，同步暂不可用（本地导入与整理不受影响）' : e.message)
  const runStop = () => runSync('stop', {}, '已停止同步并保留待同步项')
  const resolve = (relPath, choice) => runSync('conflict/resolve', { relPath, choice }, `冲突已处理（${relPath} → ${choice}）`)
  const conflicts = syncState?.conflicts || []
  return h('section', { className: 'juscite-backup-card', 'data-workspace-sync': true, 'aria-label': '工作空间双向同步' },
    h('h2', null, '工作空间双向同步'), h('p', null, '单执行器（full > up > down）：显式选定根、文件范围与目标云端 profile。冲突默认保留本地备份与云端版本，由你裁决后替换并可回滚。'),
    syncState?.profile && h('p', { 'data-sync-profile': true }, `目标：${syncState.profile.origin} · 版本：${syncState.profile.version} · 外发域：${syncState.profile.outboundHost || '未指定'}`),
    syncState && h('p', { 'data-sync-stage': syncState.stage || syncState.state }, `阶段：${SYNC_STAGES[syncState.stage] || syncState.stage || syncState.state} · 待同步：${syncState.pendingCount ?? 0} 项`),
    (syncState?.offlineNotice || (syncState?.pendingCount > 0 && syncState?.state !== 'syncing')) && h('p', { className: 'juscite-backup-notice', 'data-sync-offline-notice': true }, syncState.offlineNotice || '待同步项已保留、未外发'),
    err && h('p', { role: 'alert', className: 'juscite-backup-error' }, err), msg && h('p', { role: 'status', className: 'juscite-backup-notice' }, msg),
    h('label', null, '工作区根 ID（留空用当前活动根）', h('input', { value: rootId, onChange: e => setRootId(e.target.value), placeholder: 'activeWorkspaceId' })),
    h('label', null, '远端 Profile ID', h('input', { value: profileId, onChange: e => setProfileId(e.target.value), placeholder: 'default' })),
    h('label', null, '指定同步文件（每行或逗号分隔相对路径，留空按已登记集合）', h('input', { value: pathsText, onChange: e => setPathsText(e.target.value), placeholder: '例：合同/草稿.txt' })),
    h('div', { className: 'juscite-backup-actions' }, button('开始同步', runStart, { disabled: busy, className: 'juscite-backup-button primary' }), button('停止同步', runStop, { disabled: busy }), button('刷新同步状态', () => { void refresh() }, { disabled: busy })),
    conflicts.length > 0 && h('div', { 'data-sync-conflicts': true, style: { marginTop: 12 } },
      h('h3', { style: { fontSize: 14, margin: '8px 0' } }, `冲突裁决（${conflicts.length}）`),
      conflicts.map(c => h('article', { key: c.relPath, className: 'juscite-backup-point', 'data-sync-conflict-item': c.relPath },
        h('strong', null, `${c.relPath} · ${c.choice ? '已选 ' + c.choice : '待裁决'}`), h('p', null, `本地备份：${c.backupPath || '无'} · 云端副本：${c.remotePath || '无'}`),
        h('div', { className: 'juscite-backup-actions' }, button('保留本地副本', () => { void resolve(c.relPath, 'local') }, { disabled: busy }), button('保留云端副本', () => { void resolve(c.relPath, 'remote') }, { disabled: busy }), (c.rollbackPath || c.backupPath) && button('从备份回滚', () => { void resolve(c.relPath, 'rollback') }, { disabled: busy }))))))
}

export function BackupPage({ mode } = {}) {
  const recovery = mode === 'recovery', [maintenance, setMaintenance] = useState(null), [stateError, setStateError] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState(''), [loginRequired, setLoginRequired] = useState(false)
  const [archive, setArchive] = useState(''), [restoreMode, setRestoreMode] = useState('merge'), [directory, setDirectory] = useState(''), [jobId, setJobId] = useState(() => localStorage.getItem('juscite.backup.jobId') || ''), [job, setJob] = useState(null), [prepared, setPrepared] = useState(null), [points, setPoints] = useState([]), [confirmation, setConfirmation] = useState(null), [consent, setConsent] = useState(false)
  const file = useRef(null), dialog = useRef(null), offline = recovery || maintenance?.blocked, working = busy || maintenance?.busy || job?.status === 'running', available = maintenance && maintenance.phase !== 'unavailable' && !stateError
  const emit = () => { window.dispatchEvent(new Event('juscite:maintenance-changed')); window.dispatchEvent(new Event('juscite:access-changed')) }
  const refreshState = async () => { if (typeof window.dsGui.getMaintenanceState !== 'function') throw Error('本机维护状态接口不可用'); const v = await window.dsGui.getMaintenanceState(); setMaintenance(v); setStateError(''); return v }
  useEffect(() => { let live = true, pending = false; const r = async () => { if (pending) return; pending = true; try { const v = await window.dsGui.getMaintenanceState?.(); if (!v || typeof v.busy !== 'boolean' || typeof v.blocked !== 'boolean') throw Error('本机维护状态尚不可读取'); if (live) { setMaintenance(v); setStateError('') } } catch (f) { if (live) setStateError(f.message) } finally { pending = false } }; void r(); const t = setInterval(() => { void r() }, 1000); return () => { live = false; clearInterval(t) } }, [])
  useEffect(() => { if (offline || !available || busy || maintenance.busy || loginRequired) return; let live = true; backupAction({ action: 'rollback-list' }).then(v => { if (live) setPoints(v.items || []) }, f => { if (live) setError(f.message) }); return () => { live = false } }, [offline, !!available, busy, maintenance?.busy, loginRequired])
  useEffect(() => { if (!jobId || offline || !available || busy || maintenance.busy || loginRequired) return; let live = true, pending = false, t; const r = async () => { if (pending) return; pending = true; try { const v = await backupAction({ action: 'status', job: jobId }); if (live) { setJob(v.job); if (v.job.status !== 'running') clearInterval(t) } } catch (f) { if (live) setError(f.message); clearInterval(t) } finally { pending = false } }; void r(); t = setInterval(() => { void r() }, 800); return () => { live = false; clearInterval(t) } }, [jobId, offline, !!available, busy, maintenance?.busy, loginRequired])
  useEffect(() => { setConsent(false); if (!confirmation) return; const b = document.activeElement; dialog.current?.querySelector('input,button')?.focus(); return () => { if (b?.isConnected) b.focus() } }, [confirmation])
  const run = async (work, message) => { setBusy(true); setError(''); setNotice(''); try { await work(); if (message) setNotice(message) } catch (f) { setError(f.message); if (f.details?.restarted || f.code === 'backup_restore_failed_rolled_back') { setLoginRequired(true); emit() } } finally { setBusy(false); try { await refreshState() } catch (f) { setStateError(f.message) } } }
  const remember = id => { setJobId(id); localStorage.setItem('juscite.backup.jobId', id) }
  const begin = op => { void run(async () => { setPrepared(null); setConfirmation(null); setJob(null); const v = await backupAction({ action: op, ...(op === 'export' ? (directory ? { outputDirectory: directory } : {}) : { archivePath: archive, mode: restoreMode }) }); remember(v.job); setJob({ id: v.job, operation: op, status: 'running', target: v.target }); if (op === 'prepare') setPrepared({ jobId: v.job, archivePath: archive, mode: restoreMode }) }, op === 'export' ? '备份作业已开始，完成后会显示归档位置。' : '正在校验归档，尚未写入业务资料。') }
  const chooseDirectory = () => { void run(async () => { const v = await backupAction({ action: 'pick-output-directory' }); if (!v.cancelled) setDirectory(v.directory) }, '') }
  const chooseArchive = e => { const s = e.target.files?.[0]; e.target.value = ''; if (!s) return; try { const p = window.dsGui.getLocalFilePath(s); if (!p) throw Error('无法取得本机文件路径，请从桌面文件选择器重新选择。'); setArchive(p); setPrepared(null); setConfirmation(null); setError('') } catch (f) { setError(f.message) } }
  const cancel = () => { void run(async () => { await backupAction({ action: 'cancel', job: jobId }); setJob((await backupAction({ action: 'status', job: jobId })).job) }, '作业取消请求已提交；以实际作业状态为准。') }
  const ready = prepared && job?.id === prepared.jobId && job.operation === 'prepare' && job.status === 'completed' && job.result?.ok === true && job.result.mode === prepared.mode && archive === prepared.archivePath && restoreMode === prepared.mode
  const ask = v => { setConsent(false); setConfirmation(v); setError('') }
  const execute = () => { if (!consent || !confirmation) return; void run(async () => { if (typeof window.jusciteEnsureStepUp !== 'function') throw Error('身份验证入口尚未就绪，未执行维护。'); if (!await window.jusciteEnsureStepUp()) { setNotice('已取消身份验证，未执行维护。'); return } const target = confirmation; if (target.action === 'apply' && !ready) throw Error('恢复预览已改变，请重新校验并确认。'); setConfirmation(null); const pending = backupAction({ action: target.action, ...(target.action === 'apply' ? { job: prepared.jobId } : target.action === 'rollback' ? { path: target.path } : {}) }); emit(); const result = await pending; if (result?.ok !== true || result.restarted !== true) throw Error('维护未回传重启完成确认，请检查本机维护状态。'); setPrepared(null); setJob(null); setJobId(''); localStorage.removeItem('juscite.backup.jobId'); setLoginRequired(true); setNotice('维护已完成，业务服务已重新启动。请重新登录后核对资料。'); emit() }, '') }
  const button = (text, onClick, extra = {}) => h('button', { type: 'button', className: 'juscite-backup-button', onClick, ...extra }, text)
  const phase = maintenance?.phase || '', pendingRecovery = maintenance?.blocked && !maintenance?.busy, completed = job?.status === 'completed', failed = job?.status === 'failed' || job?.status === 'interrupted'
  return h('main', { className: 'juscite-backup-page', 'aria-label': offline ? '本机恢复维护' : '备份与恢复' },
    h('header', null, h('h1', null, offline ? '本机恢复维护' : '备份与恢复'), h('p', null, offline ? '完成本机维护后再继续使用业务页面。' : '将业务资料、原件与已纳入的公共配置保存在本机归档。账户口令、模型密钥及独立记忆服务的数据不在此归档内。')),
    h('section', { className: 'juscite-backup-state', 'aria-label': '本机维护状态', role: 'status' }, h('strong', null, stateError || MAINTENANCE_LABELS[phase] || '正在读取本机维护状态…'), maintenance?.busy && h('p', null, '请等待本机维护完成。停机期间通过桌面维护接口读取进度。'), maintenance?.code && h('p', { className: 'juscite-backup-error' }, BACKUP_MESSAGES[maintenance.code] || '维护错误代码：' + maintenance.code), maintenance?.blocked && !maintenance?.busy && h('p', null, '此处只处理本机维护记录；业务服务保持停止，未请求业务HTTP判断恢复结果。'), button('刷新维护状态', () => { void run(async () => {}, '') }, { disabled: busy })),
    error && h('p', { role: 'alert', className: 'juscite-backup-error' }, error), notice && h('p', { role: 'status', className: 'juscite-backup-notice' }, notice), loginRequired && h('p', { className: 'juscite-backup-notice' }, '请重新登录；服务重启后的业务接口401表示需要新会话。'),
    offline ? h('section', { className: 'juscite-backup-card', 'aria-label': '恢复未完成的维护' }, h('h2', null, '恢复未完成的维护'), h('p', null, '按本机保留的维护记录完成恢复或回滚，再重新启动业务服务。当前凭据、数据根与已安装来源继续由本机拥有者保留。'), button('检查记录并恢复服务', () => ask({ action: 'recover' }), { disabled: !available || !pendingRecovery || busy, className: 'juscite-backup-button primary' }))
      : !loginRequired && h(Fragment, null,
        h('div', { className: 'juscite-backup-columns' },
          h('section', { className: 'juscite-backup-card', 'aria-label': '导出本机备份' }, h('h2', null, '导出本机备份'), h('p', null, '导出完整性清单、原件清单CSV及ZIP64归档。作业完成后才会提供归档位置。'), h('label', null, '输出目录', h('input', { readOnly: true, value: directory, placeholder: '使用已配置的默认备份目录' })), h('div', { className: 'juscite-backup-actions' }, button('选择输出目录', chooseDirectory, { disabled: !available || working }), button('使用默认目录', () => setDirectory(''), { disabled: !available || working || !directory }), button('开始导出', () => begin('export'), { disabled: !available || working, className: 'juscite-backup-button primary' }))),
          h('section', { className: 'juscite-backup-card', 'aria-label': '从归档恢复' }, h('h2', null, '从归档恢复'), h('input', { ref: file, type: 'file', accept: '.zip', hidden: true, 'aria-label': '选择本机备份ZIP', onChange: chooseArchive }), h('label', null, '备份归档', h('input', { readOnly: true, value: archive, placeholder: '请选择本机备份ZIP' })), button('浏览备份归档', () => file.current.click(), { disabled: !available || working }), h('label', null, '恢复方式', h('select', { 'aria-label': '恢复方式', value: restoreMode, disabled: working, onChange: e => { setRestoreMode(e.target.value); setPrepared(null); setConfirmation(null) } }, h('option', { value: 'merge' }, '合并：只补缺失资料'), h('option', { value: 'replace' }, '替换：先留回滚点再恢复'))), h('p', null, restoreMode === 'merge' ? '合并保留本机已有记录与原件，只补缺项。' : '替换会更新当前业务资料，执行前先创建完整回滚点。'), button('校验并预览', () => begin('prepare'), { disabled: !available || working || !archive, className: 'juscite-backup-button primary' }))),
        available && h(BackupSettings, { button, directory, chooseDirectory, job, restore: p => { setArchive(p); setPrepared(null); setConfirmation(null) } }),
        h(DataPortabilityCard, { button }), h(WorkspaceSyncCard, { button }), h(AccountLifecycleCard, { button }),
        h('section', { className: 'juscite-backup-card', 'data-backup-automation': true, 'aria-label': '自动备份、WebDAV、文件夹同步与传输' }, h('h2', null, '自动备份与传输'),
          h('p', null, '日/周自动备份与保留份数（不要求 WebDAV 启用；输出目录禁入受备份源内）、WebDAV 快照同步（凭据入 keychain，未启用零外网）、案件文件夹游标同步（/workspace-sync/*）与断点下载/受控 OSS 直传（/transfers/*，302 与未授权域拒发）。'),
          h('div', { className: 'juscite-backup-actions' },
            button('刷新备份计划', () => { void homeRequest('juscite-workspace/backup/schedule').then(v => setNotice('计划频率：' + (v.schedule?.cadence || 'daily') + '，保留 ' + (v.schedule?.retentionCount ?? 2) + ' 份')).catch(e => setError(e.message)) }),
            button('刷新同步状态', () => { void homeRequest('juscite-workspace/workspace-sync/status').then(v => setNotice('文件夹同步：' + (v.configured ? v.scopeKey : '未配置'))).catch(e => setError(e.message)) }),
            button('刷新传输列表', () => { void homeRequest('juscite-workspace/transfers/list').then(v => setNotice('传输条目：' + (v.items?.length ?? 0) + ' 项')).catch(e => setError(e.message)) }),
            button('刷新下载状态', () => { void homeRequest('juscite-workspace/transfers/status').then(v => setNotice('下载状态：' + (v.items?.length ?? 0) + ' 项' + (v.items?.[0] ? (' · ' + v.items[0].status) : ''))).catch(e => setError(e.message)) }),
            button('取消最近下载', () => { void homeRequest('juscite-workspace/transfers/status').then(v => { const act = (v.items || []).find(i => ['preparing', 'downloading', 'writing'].includes(i.status)); if (!act) { setNotice('当前无进行中的下载任务'); return } return homeRequest('juscite-workspace/transfers/cancel', { id: act.id }).then(() => setNotice('已请求取消下载：' + act.id)) }).catch(e => setError(e.message)) }))),
        job && h('section', { className: 'juscite-backup-card', 'aria-label': '备份作业' }, h('header', { className: 'juscite-backup-row' }, h('h2', null, (job.operation === 'prepare' ? '归档校验' : '备份导出') + ' · ' + (JOB_LABELS[job.status] || '状态未确认')), job.status === 'running' && button('取消作业', cancel, { disabled: busy || maintenance?.busy })), failed && h('p', { role: 'alert', className: 'juscite-backup-error' }, job.status === 'interrupted' ? '上次作业已中断，请重新导出或重新校验；未执行恢复。' : BACKUP_MESSAGES[job.code] || '作业未完成，错误代码：' + (job.code || 'backup_operation_failed')), completed && job.operation === 'export' && h(Fragment, null, h('p', null, '归档已完成。' + (Number.isInteger(job.result?.files) ? ' 共 ' + job.result.files + ' 个归档条目。' : '')), h('label', null, '归档位置', h('input', { readOnly: true, value: job.result?.archive || '' }))), completed && job.operation === 'prepare' && h('p', null, ready ? '校验通过，可以核对以下预览。' : '校验作业已完成；请重新选择并校验归档，以确认当前恢复来源。')),
        ready && h('section', { className: 'juscite-backup-card', 'aria-label': '恢复预览' }, h('h2', null, '恢复预览'), h('p', null, '已校验的归档：' + prepared.archivePath), h('p', null, '执行方式：' + (prepared.mode === 'merge' ? '合并，只补缺项' : '替换，执行前先留回滚点')), h('p', null, '确认后将暂停本机业务服务，保留执行前回滚点，恢复资料并应用可恢复的公共配置，再重新启动。当前凭据、数据根与安装来源不会从归档替换。'), button('核对并准备恢复', () => ask({ action: 'apply', archivePath: prepared.archivePath, mode: prepared.mode }), { disabled: working || !available, className: 'juscite-backup-button primary' })),
        h('section', { className: 'juscite-backup-card', 'aria-label': '最近回滚点' }, h('header', { className: 'juscite-backup-row' }, h('h2', null, '最近3个回滚点'), button('刷新回滚点', () => { void run(async () => setPoints((await backupAction({ action: 'rollback-list' })).items || []), '') }, { disabled: working || !available })), points.length ? points.slice(0, 3).map((p, idx) => h('article', { key: p, className: 'juscite-backup-point' }, h('strong', null, '回滚点 ' + (idx + 1)), h('p', null, p), button('从此点回滚', () => ask({ action: 'rollback', path: p }), { disabled: working || !available }))) : h('p', null, '尚无可用回滚点。执行恢复前由维护拥有者创建。'))),
    confirmation && h('div', { className: 'juscite-backup-overlay', onKeyDown: e => { if (e.key === 'Escape' && !busy) setConfirmation(null); if (e.key === 'Tab') { const nodes = [...dialog.current.querySelectorAll('input,button:not([disabled])')], target = e.shiftKey && document.activeElement === nodes[0] ? nodes.at(-1) : !e.shiftKey && document.activeElement === nodes.at(-1) ? nodes[0] : null; if (target) { e.preventDefault(); target.focus() } } } }, h('section', { ref: dialog, role: 'alertdialog', 'aria-modal': true, 'aria-label': '确认本机恢复', className: 'juscite-backup-confirm' }, h('h2', null, confirmation.action === 'apply' ? '确认停机并恢复归档' : confirmation.action === 'rollback' ? '确认回滚当前资料' : '确认处理未完成的维护'), h('p', null, confirmation.archivePath || confirmation.path || '按本机持久维护记录完成恢复或回滚。'), confirmation.mode && h('p', null, '恢复方式：' + (confirmation.mode === 'merge' ? '只补缺项' : '替换当前资料')), h('p', null, '执行期间业务服务暂停；完成后需要重新登录。失败时保留回滚点，未能回滚时保持停机。'), h('label', { className: 'juscite-backup-consent' }, h('input', { type: 'checkbox', checked: consent, onChange: e => setConsent(e.target.checked) }), '我已核对来源与恢复方式，确认执行本机维护'), h('div', { className: 'juscite-backup-actions' }, button('暂不执行', () => setConfirmation(null), { disabled: busy }), button('验证身份并执行', execute, { disabled: !consent || busy, className: 'juscite-backup-button primary' })))))
}

export const backupCss = `.juscite-backup-page{font:inherit;color:var(--ds-text);padding:24px;max-width:1160px;margin:auto}.juscite-backup-page h1{font-size:24px;font-weight:600;margin:0 0 10px}.juscite-backup-page h2{font-size:17px;font-weight:550;margin:0 0 12px}.juscite-backup-page p{font-size:13px;line-height:1.75;color:var(--ds-text-muted);overflow-wrap:anywhere}.juscite-backup-state{padding:16px 0;margin:20px 0;border-top:1px solid var(--ds-border);border-bottom:1px solid var(--ds-border)}.juscite-backup-state strong{display:block;font-size:14px}.juscite-backup-columns{display:grid;grid-template-columns:1fr 1fr;gap:18px}.juscite-backup-card{padding:20px;border:1px solid var(--ds-border);border-radius:8px;background:var(--ds-surface-card);margin-bottom:18px;min-width:0}.juscite-backup-page label{display:flex;flex-direction:column;font-size:12px;gap:8px;margin:14px 0}.juscite-backup-page input,.juscite-backup-page select{font:inherit;color:var(--ds-text);background:var(--ds-surface-card);border:1px solid var(--ds-border);border-radius:6px;padding:8px;min-height:36px;min-width:0;width:100%;box-sizing:border-box}.juscite-backup-actions,.juscite-backup-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.juscite-backup-row{justify-content:space-between}.juscite-backup-button{font:inherit;font-size:13px;color:var(--ds-text);background:var(--ds-surface-card);border:1px solid var(--ds-border);border-radius:6px;padding:7px 11px;min-height:34px;cursor:pointer;margin-top:8px}.juscite-backup-button.primary{background:var(--ds-text);color:var(--ds-surface-card);border-color:var(--ds-text)}.juscite-backup-button:disabled{opacity:.45;cursor:default}.juscite-backup-page .juscite-backup-error{color:var(--ds-danger);padding:10px 0}.juscite-backup-page .juscite-backup-notice{border-left:3px solid var(--ds-text-muted);padding:10px 14px;background:var(--ds-surface-subtle)}.juscite-backup-point{padding:12px 0;border-top:1px solid var(--ds-border)}.juscite-backup-point strong{font-size:13px}.juscite-backup-overlay{position:fixed;inset:0;background:#0005;z-index:60;display:flex;align-items:center;justify-content:center;padding:20px}.juscite-backup-confirm{max-width:600px;max-height:calc(100vh - 40px);overflow:auto;padding:24px;border:1px solid var(--ds-border);border-radius:10px;background:var(--ds-surface-card)}.juscite-backup-page .juscite-backup-consent{flex-direction:row;align-items:center;line-height:1.7}.juscite-backup-consent input{width:16px;min-height:16px;flex-shrink:0}.juscite-backup-page :focus-visible{outline:2px solid var(--ds-text);outline-offset:2px}@media(max-width:760px){.juscite-backup-columns{grid-template-columns:1fr;gap:0}.juscite-backup-page{padding:18px}.juscite-backup-card{padding:16px}.juscite-backup-overlay{padding:12px}.juscite-backup-confirm{padding:18px}}`
