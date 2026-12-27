import { h, Fragment, useState, useEffect, control, homeRequest, wsRequest } from './api.js'

function renderDocumentName(template, ctx = {}) {
  const orig = String(ctx.origName || '未命名'), dot = orig.lastIndexOf('.')
  const ext = dot > 0 ? orig.slice(dot) : '', stem = dot > 0 ? orig.slice(0, dot) : orig, raw = String(template || '').trim()
  if (!raw) return orig
  const dict = { caseId: ctx.caseId || '', origName: orig, stem, ext, date: ctx.date || '', party: ctx.party || '', direction: ctx.direction || '', keywords: ctx.keywords || '' }
  return raw.replace(/\{([a-zA-Z0-9_]+)\}/g, (_m, k) => (dict[k] ? String(dict[k]).trim() : `{${k}}`))
}

export function CommunityEntry() {
  const [state, setState] = useState(null)
  const load = () => {
    setState({ status: 'loading' })
    homeRequest('juscite-workspace/community').then(v => setState(v?.enabled === true ? { status: 'ready', title: v.title, imageDataUrl: v.imageDataUrl } : { status: 'disabled' }), e => setState({ status: 'error', message: e.message || String(e) }))
  }
  return h('section', { 'data-workspace-community': '', className: 'juscite-backup-card' }, h('h2', null, '社区'),
    (state === null || state.status === 'idle') && h('p', null, '按需加载社区信息；不点击不发起任何网络请求。'),
    state?.status === 'loading' && h('p', null, '正在读取社区信息…'),
    state?.status === 'disabled' && h('p', null, '社区未配置。'),
    state?.status === 'ready' && h(Fragment, null, h('p', null, state.title || '产品社区'), h('img', { src: state.imageDataUrl, alt: '社区二维码', style: { maxWidth: 240 } })),
    state?.status === 'error' && h('p', { role: 'alert' }, '社区信息加载失败：' + state.message),
    (state === null || state.status === 'idle' || state.status === 'error') && h('button', { type: 'button', className: 'juscite-backup-button', onClick: load }, state?.status === 'error' ? '重试加载社区信息' : '加载社区信息'))
}

function InboxFooter({ selected, namingPreview, template, caseId, metadata, batch, splitPlan, doBatch }) {
  return h(Fragment, null,
    (selected || namingPreview) && h('p', { style: { fontSize: 12 } }, `命名预览：${namingPreview?.newName || renderDocumentName(template, { caseId, origName: selected?.origName, ...metadata })}${namingPreview?.missing?.length ? `（缺失：${namingPreview.missing.join(', ')}）` : ''}`),
    batch && h('div', { 'data-inbox-batch': '', style: { marginTop: 8 } },
      h('p', null, `批次 ${batch.batchId}：成功 ${batch.succeeded} / partial ${batch.partial} / 失败 ${batch.failed} / 待处理 ${batch.pending}（总计 ${batch.total}）`),
      batch.items?.filter(x => x.status !== 'succeeded').map(x => h('div', { key: x.itemID }, `${x.itemID}: ${x.status} ${x.error} `, h('button', { type: 'button', onClick: () => doBatch([x.itemID]) }, '重试单项')))),
    splitPlan && h('div', { 'data-inbox-split-plan': '', style: { border: '1px solid var(--ds-border)', padding: 8, marginTop: 8 } },
      h('strong', null, `拆分预案（${splitPlan.multi ? '多案' : '单案'}，候选 ${splitPlan.cases?.length || 0}）`),
      (splitPlan.warnings || []).map((w, i) => h('p', { key: i, role: 'alert' }, w)),
      h('ul', null, (splitPlan.cases || []).map(c => h('li', { key: c.dir }, `${c.suggestedName}（${c.docCount} 文件，默认${c.defaultSelected ? '勾选' : '不选'}）`))),
      h('ul', null, (splitPlan.ignored || []).map((ig, i) => h('li', { key: i }, `忽略：${ig.path} — ${ig.reason}`)))))
}

export function InboxPage() {
  const [items, setItems] = useState([]), [sources, setSources] = useState([]), [tab, setTab] = useState('all'), [selected, setSelected] = useState(null)
  const [checkedIds, setCheckedIds] = useState({}), [watchDir, setWatchDir] = useState(''), [splitRoot, setSplitRoot] = useState(''), [splitPlan, setSplitPlan] = useState(null)
  const [caseId, setCaseId] = useState(''), [folder, setFolder] = useState(''), [template, setTemplate] = useState('{origName}')
  const [metadata, setMetadata] = useState({ date: '', party: '', direction: '', keywords: '' }), [namingPreview, setNamingPreview] = useState(null), [batch, setBatch] = useState(null), [msg, setMsg] = useState('')
  const onErr = e => setMsg(e.message || String(e))
  const refresh = () => homeRequest('juscite-workspace/inbox').then(v => { setItems(Array.isArray(v?.items) ? v.items : []); setSources(Array.isArray(v?.sources) ? v.sources : []) }).catch(onErr)
  useEffect(() => { refresh() }, [])
  const previewNaming = t => homeRequest('juscite-docs/naming/render', { pattern: template, originalName: t?.origName || '', fields: { caseId, ...metadata } }).then(setNamingPreview).catch(onErr)
  const doScan = () => homeRequest('juscite-workspace/inbox/scan', { dir: watchDir }).then(v => { setMsg(`扫描完成：新增 ${v.added?.length || 0}，未稳定 ${v.unstable?.length || 0}，缺失 ${v.missing?.length || 0}`); refresh() }).catch(onErr)
  const doAssign = id => homeRequest('juscite-workspace/inbox/assign', { id, caseId, folder, template, metadata }).then(v => { setMsg(`指派成功：${v.documentId} r${v.revision}`); refresh() }).catch(onErr)
  const doBatch = ids => homeRequest('juscite-workspace/inbox/batch', { ids, defaults: { caseId, folder, template, metadata } }).then(v => { setBatch(v); refresh() }).catch(onErr)
  const doPlanSplit = () => homeRequest('juscite-workspace/inbox/plan-split', { root: splitRoot }).then(setSplitPlan).catch(onErr)
  const filtered = tab === 'all' ? items : items.filter(it => it.sourceKind === tab), selectedIds = Object.keys(checkedIds).filter(k => checkedIds[k])
  return h('section', { 'data-workspace-inbox': '', className: 'juscite-backup-card' }, h('h2', null, '收件箱与批量入卷'), msg && h('p', { role: 'status' }, msg),
    h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 } }, [['all', '全部来源'], ['imap', '邮件账号'], ['watch_dir', '观察目录'], ['manual', '手动上传'], ['court_inbox', '法院来源']].map(([k, l]) => h('button', { key: k, type: 'button', className: 'juscite-backup-button', onClick: () => setTab(k), 'aria-pressed': tab === k }, l))),
    h('p', { style: { fontSize: 12 } }, `已登记来源：${sources.length}（法院在线适配器未接入时不会显示同步成功）`),
    h('div', { style: { display: 'flex', gap: 8, marginBottom: 8 } },
      h('input', { style: control, placeholder: '观察目录路径', value: watchDir, onChange: e => setWatchDir(e.target.value) }), h('button', { type: 'button', className: 'juscite-backup-button', onClick: doScan }, '扫描一次'),
      h('input', { style: control, placeholder: '多案拆分目录', value: splitRoot, onChange: e => setSplitRoot(e.target.value) }), h('button', { type: 'button', className: 'juscite-backup-button', onClick: doPlanSplit }, '预览拆分预案')),
    h('ul', null, filtered.map(it => h('li', { key: it.itemID }, h('input', { type: 'checkbox', checked: !!checkedIds[it.itemID], onChange: e => setCheckedIds(p => ({ ...p, [it.itemID]: e.target.checked })) }), ' ', `[${it.sourceKind}] ${it.origName} (${it.status}) `,
      h('button', { type: 'button', onClick: () => homeRequest(`juscite-workspace/inbox/item?id=${encodeURIComponent(it.itemID)}`).then(v => setSelected(v.item)).catch(onErr) }, '预览'), ' ', h('button', { type: 'button', onClick: () => doAssign(it.itemID) }, '指派')))),
    selected && h('div', { 'data-inbox-preview': '', style: { border: '1px solid var(--ds-border)', padding: 8, marginTop: 8 } }, h('strong', null, `预览：${selected.origName}`), h('pre', { style: { whiteSpace: 'pre-wrap' } }, selected.bodyFull || selected.docText || '(无文本)'), selected.reviewHint && h('p', null, selected.reviewHint)),
    h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 } },
      h('input', { style: control, placeholder: '目标案件 ID', value: caseId, onChange: e => setCaseId(e.target.value) }), h('input', { style: control, placeholder: '目标文件夹', value: folder, onChange: e => setFolder(e.target.value) }),
      h('input', { style: control, placeholder: '命名模板如 {date}_{origName}', value: template, onChange: e => setTemplate(e.target.value) }),
      h('input', { style: control, placeholder: '日期', value: metadata.date, onChange: e => setMetadata(m => ({ ...m, date: e.target.value })) }),
      h('input', { style: control, placeholder: '来往主体', value: metadata.party, onChange: e => setMetadata(m => ({ ...m, party: e.target.value })) }),
      h('button', { type: 'button', className: 'juscite-backup-button', disabled: !selectedIds.length, onClick: () => doBatch(selectedIds) }, `批量入卷 (${selectedIds.length})`),
      h('button', { type: 'button', className: 'juscite-backup-button', onClick: () => previewNaming(selected) }, '命名预览（docs）')),
    h(InboxFooter, { selected, namingPreview, template, caseId, metadata, batch, splitPlan, doBatch }))
}

export function GroupDiscussionPanel({ onSelectThread } = {}) {
  const [docId, setDocId] = useState(''), [docText, setDocText] = useState(''), [question, setQuestion] = useState('')
  const [maxRounds, setMaxRounds] = useState(3), [maxMessages, setMaxMessages] = useState(10), [roles, setRoles] = useState('risk,compliance')
  const [state, setState] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const callDisc = (path, body) => wsRequest(path, body, '审校讨论操作失败')
  const run = async fn => { setBusy(true); setError(''); setNotice(''); try { await fn() } catch (e) { setError(e.message) } finally { setBusy(false) } }
  const start = () => run(async () => {
    const members = roles.split(',').map(s => s.trim()).filter(Boolean).slice(0, 6).map((handle, i) => ({ member_id: 'm' + (i + 1), handle, profile: handle, angle: handle }))
    setState(await callDisc('/discussions/start', { docSnapshotId: docId || undefined, docText, question, members, maxRounds: Number(maxRounds) || 3, maxMessages: Number(maxMessages) || 10 }))
    setNotice('已创建审校讨论（需显式推进或开启定时器）')
  })
  const stop = () => state?.discussion?.id && run(async () => { setState(await callDisc('/discussions/cancel', { id: state.discussion.id })); setNotice('已停止本讨论并仅中断其未完成回合') })
  const step = () => state?.discussion?.id && run(async () => { await callDisc('/discussions/tick', { id: state.discussion.id }); setState(await callDisc('/discussions/item?id=' + encodeURIComponent(state.discussion.id))) })
  const cont = () => state?.discussion?.id && run(async () => { setState(await callDisc('/discussions/continue', { id: state.discussion.id })); setNotice('已追加一轮预算') })
  const adopt = opinionId => state?.discussion?.id && run(async () => { const res = await callDisc('/discussions/adopt', { id: state.discussion.id, opinionId }); setNotice('已写入文书 ' + res.adoptedDocId); setState(await callDisc('/discussions/item?id=' + encodeURIComponent(state.discussion.id))) })
  const cancelledCount = (state?.opinions || []).filter(o => o.status === 'cancelled').length
  return h('section', { 'data-group-discussion': '', style: { padding: 12 } }, h('h2', null, '审校讨论（托管房间）'),
    h('p', { style: { fontSize: 12, color: 'var(--ds-text-muted)' } }, '默认不后台自开；成员输出仅作不可信意见（多数一致不当法律正确），仅点击「采纳」才写入文书。'),
    error && h('p', { role: 'alert', style: { color: 'var(--ds-danger)' } }, error), notice && h('p', { role: 'status' }, notice),
    h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 8 } },
      h('input', { 'aria-label': '稿件快照 ID', placeholder: '选定稿件 ID', value: docId, onChange: e => setDocId(e.target.value), style: control }),
      h('input', { 'aria-label': '成员角度（2-6）', placeholder: '逗号分隔 handle（2-6）', value: roles, onChange: e => setRoles(e.target.value), style: control }),
      h('input', { 'aria-label': '轮数上限', type: 'number', min: 1, value: maxRounds, onChange: e => setMaxRounds(e.target.value), style: { ...control, width: 80 } }),
      h('input', { 'aria-label': '消息上限', type: 'number', min: 1, value: maxMessages, onChange: e => setMaxMessages(e.target.value), style: { ...control, width: 80 } })),
    h('textarea', { 'aria-label': '冻结稿件正文', placeholder: '选定稿件快照内容', rows: 2, value: docText, onChange: e => setDocText(e.target.value), style: { ...control, width: '100%', marginBottom: 8 } }),
    h('input', { 'aria-label': '审校问题', placeholder: '输入审校问题（可用 @handle 点名）', value: question, onChange: e => setQuestion(e.target.value), style: { ...control, width: '100%', marginBottom: 8 } }),
    h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 } },
      h('button', { type: 'button', disabled: busy || !question.trim(), onClick: start, style: control }, '开始讨论'),
      state?.discussion && h('button', { type: 'button', disabled: busy, onClick: step, style: control }, '推进一任务'),
      state?.discussion?.status === 'bounded' && h('button', { type: 'button', disabled: busy, onClick: cont, style: control }, '继续（增加预算）'),
      state?.discussion && h('button', { type: 'button', disabled: busy, onClick: stop, style: control }, '停止讨论')),
    cancelledCount > 0 && h('p', { role: 'status', 'data-stale-cancelled': cancelledCount }, `提示：检测到 ${cancelledCount} 条旧稿/过期意见已标 cancelled。`),
    (state?.tasks || []).length > 0 && h('div', { 'data-discussion-tasks': '' }, h('h3', null, '任务列表'), h('ul', null, state.tasks.map(t => h('li', { key: t.task_id }, `${t.task_id.slice(0, 14)} · @${t.member_handle} · R${t.round_index + 1} · ${t.status} `, t.member_thread_id && onSelectThread && h('button', { type: 'button', onClick: () => onSelectThread(t.member_thread_id) }, '跳转原线程'))))),
    (state?.opinions || []).length > 0 && h('table', { 'data-discussion-opinions': '', style: { width: '100%', borderCollapse: 'collapse' } },
      h('thead', null, h('tr', null, ['成员', '意见（不可信）', '差异', '出处', '状态/操作'].map(c => h('th', { key: c, style: { textAlign: 'left', borderBottom: '1px solid var(--ds-border)' } }, c)))),
      h('tbody', null, state.opinions.map(o => h('tr', { key: o.id }, h('td', null, '@' + o.member_handle), h('td', null, o.opinion), h('td', null, o.diff), h('td', null, o.citations), h('td', null, o.status === 'active' ? h('button', { type: 'button', disabled: busy, onClick: () => adopt(o.id) }, '采纳写文书') : o.status))))))
}

export function ChangeRunsCard() {
  const [runs, setRuns] = useState([]), [error, setError] = useState('')
  const reload = async () => { try { setRuns((await wsRequest('/changes/runs', undefined, '改动留痕加载失败')).runs || []) } catch (e) { setError(e.message) } }
  useEffect(() => { void reload() }, [])
  return h('section', { 'data-change-runs-card': '', style: { padding: 12 } }, h('h2', null, '改动留痕'),
    error && h('p', { role: 'alert', style: { color: 'var(--ds-danger)' } }, error),
    runs.length === 0 ? h('p', null, '暂无改动留痕记录。') : h('ul', null, runs.map(r => h('li', { key: r.runId },
      `${r.runId} · ${r.occurrence.action} · ${r.occurrence.state}`,
      r.unknownWrite && h('span', { 'data-unknown-write': 'true', style: { marginLeft: 6 } }, '未知写入'),
      r.occurrence.state === 'cancelled' && h('span', { style: { marginLeft: 6 } }, '已取消'),
      r.occurrence.state === 'armed' && h('button', { type: 'button', style: { ...control, marginLeft: 8 }, onClick: async () => { await wsRequest('/changes/run/cancel', { runId: r.runId }, '改动留痕加载失败'); await reload() } }, '停止')))))
}

export function DevicesSettingsCard() {
  const [lan, setLan] = useState({ listening: false, port: null, devices: [] }), [pair, setPair] = useState(null)
  const [sync, setSync] = useState({ configured: false, enabled: false, conflicts: [], rounds: [] }), [error, setError] = useState('')
  const callDev = (path, body) => wsRequest(path, body, '设备操作失败')
  const reload = async () => { try { setLan(await callDev('/devices')); setSync(await callDev('/device-sync/status')) } catch (e) { setError(e.message) } }
  useEffect(() => { void reload() }, [])
  return h('section', { 'data-devices-settings': '', style: { padding: 12 } }, h('h2', null, '设备与多端同步'),
    error && h('p', { role: 'alert', style: { color: 'var(--ds-danger)' } }, error),
    h('div', { 'data-lan-card': '', style: { marginBottom: 14 } }, h('h3', null, '移动端局域网配对（仅回环监听）'),
      h('p', { style: { fontSize: 12, color: 'var(--ds-text-muted)' } }, '显式启用后仅监听 127.0.0.1:0；跨设备访问需另有可信转发。配对设备不取得 runtime bearer。'),
      h('p', null, lan.listening ? `监听中：127.0.0.1:${lan.port}` : '未监听'),
      h('div', { style: { display: 'flex', gap: 8 } },
        h('button', { type: 'button', style: control, onClick: async () => { try { await callDev('/devices/lan/start', { port: 0 }); await reload() } catch (e) { setError(e.message) } } }, '开启回环监听'),
        h('button', { type: 'button', style: control, onClick: async () => { try { await callDev('/devices/lan/stop', {}); await reload() } catch (e) { setError(e.message) } } }, '关闭监听'),
        h('button', { type: 'button', style: control, onClick: async () => { try { setPair(await callDev('/devices/begin-pairing', { scope: { caseIds: [] }, ttlMinutes: 5 })) } catch (e) { setError(e.message) } } }, '生成配对码')),
      pair && h('p', { role: 'status' }, `单用配对码：${pair.code}（到期 ${pair.expiresAt}）`),
      h('ul', null, (lan.devices || []).map(d => h('li', { key: d.id }, `${d.label} · ${d.revoked ? '已撤销' : '有效'} · 最后访问 ${d.lastSeenAt || '无'} `, !d.revoked && h('button', { type: 'button', onClick: async () => { await callDev('/devices/revoke', { id: d.id }); await reload() } }, '撤销'))))),
    h('div', { 'data-sync-card': '' }, h('h3', null, '个人多设备同步'),
      h('p', { style: { fontSize: 12, color: 'var(--ds-text-muted)' } }, '原件仅由副设备单向加密归集至唯一主力设备；不反向下发、不副副交换。群密钥仅显示指纹，不回显明文。'),
      h('p', null, sync.configured ? `主力设备：${sync.primaryDeviceId} · ${sync.enabled ? '已启用' : '已停用'}` : '未配置个人设备组'),
      h('p', null, `待合并冲突：${(sync.conflicts || []).length} 条 · 历史轮次：${(sync.rounds || []).length} 次`)))
}
