/* Extracted panel module: panel-group-18.js */
import { api, button, color, control, h, useEffect, useState } from './shared-ui.js'

const renderTeamJoinForms = ({ teamName, setTeamName, myName, setMyName, joinTeamId, setJoinTeamId, joinCode, setJoinCode, peerUrl, setPeerUrl, busy, run, call }) => h('div', { style: { display: 'grid', gap: 8 } },
  h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8 } },
    h('input', { 'aria-label': '团队名称', placeholder: '新团队名称', value: teamName, onChange: (e) => setTeamName(e.target.value), style: control }),
    h('input', { 'aria-label': '本人名称', placeholder: '本人显示名', value: myName, onChange: (e) => setMyName(e.target.value), style: control }),
    button('创建团队', () => run(() => call('/team/join', { action: 'create', teamName, myName }), '团队已创建'), busy || !teamName.trim() || !myName.trim())),
  h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8 } },
    h('input', { 'aria-label': '团队 ID', placeholder: '团队 ID', value: joinTeamId, onChange: (e) => setJoinTeamId(e.target.value), style: control }),
    h('input', { 'aria-label': '配对码', placeholder: '6 位一次配对码', value: joinCode, onChange: (e) => setJoinCode(e.target.value), style: control }),
    h('input', { 'aria-label': '团队长地址', placeholder: 'http://127.0.0.1:PORT', value: peerUrl, onChange: (e) => setPeerUrl(e.target.value), style: control }),
    h('input', { 'aria-label': '加入显示名', placeholder: '本人显示名', value: myName, onChange: (e) => setMyName(e.target.value), style: control }),
    button('加入团队', () => run(() => call('/team/join', { teamId: joinTeamId, code: joinCode, peerUrl, myName }), '已加入团队'), busy || !joinTeamId.trim() || !joinCode.trim() || !peerUrl.trim() || !myName.trim())))
const renderTeamJoinedBody = ({ status, members, availableFields, selectedFields, toggleField, targetMemberId, setTargetMemberId, noteText, setNoteText, edits, caseId, busy, run, call }) => h('div', { style: { display: 'grid', gap: 10 } },
  h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' } },
    status.isLeader && status.pairingCode && h('span', { 'data-team-pairing': true }, `一次配对码：${status.pairingCode}`),
    button(status.lanEnabled ? '停用局域网监听' : '启用局域网监听', () => run(() => call('/team/join', { action: 'enable', enabled: !status.lanEnabled }), '监听状态已切换'), busy),
    button('立即接力同步', () => run(() => call('/team/join', { action: 'sync' }), '同步完成'), busy),
    button('清空团队缓存', () => run(() => call('/team/clear', { clearSecret: false }), '团队缓存已清空（本地案件保留）'), busy),
    button('退出团队', () => run(() => call('/team/leave', { action: 'leave' }), '已退出团队（本地案件保留）'), busy)),
  h('div', null,
    h('strong', null, '可公开登记字段（不含正文/报告/路径/密钥）：'),
    h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 4 } },
      availableFields.map((f) => h('label', { key: f, style: { display: 'inline-flex', alignItems: 'center', gap: 4 } },
        h('input', { type: 'checkbox', checked: selectedFields.has(f), disabled: busy || f === 'id' || f === 'name', onChange: () => toggleField(f) }), f)))),
  h('div', null, h('strong', null, `团队成员（${members.length}）：`), h('span', null, members.map((m) => `${m.name}(${m.role})`).join('、') || '无')),
  h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' } },
    h('select', { 'aria-label': '目标成员', value: targetMemberId, onChange: (e) => setTargetMemberId(e.target.value), style: control },
      members.map((m) => h('option', { key: m.memberId, value: m.memberId }, m.name))),
    h('input', { 'aria-label': '团队备注内容', placeholder: '输入团队备注（仅备注，不改本地案件状态）', value: noteText, onChange: (e) => setNoteText(e.target.value), style: { ...control, flex: '1 1 240px' } }),
    button('提交备注', () => run(() => call('/team/edits', { targetMemberId, caseId, field: 'note', value: noteText }).then(() => setNoteText('')), '备注已排队'), busy || !noteText.trim() || !targetMemberId),
    button('应用待处理备注', () => run(() => call('/team/edits/apply', { action: 'apply' }), '已应用本人案件待处理备注'), busy)),
  h('div', { 'data-team-edits': true },
    h('strong', null, `本案团队备注接力（${edits.length} 条${status.editsHasMore ? ' · 有更多分页' : ''}）：`),
    edits.length === 0 ? h('p', { style: { color: color.muted } }, '暂无备注。') :
      h('ul', null, edits.map((e) => h('li', { key: e.id, 'data-team-edit-state': e.state, style: { marginBottom: 4 } },
        `[${e.state}] ${e.editorName}：${e.value} `,
        e.targetMemberId === status.memberId && (e.state === 'pending' || e.state === 'applied') &&
          button('撤销', () => run(() => call('/team/edits/apply', { action: 'revert', editId: e.id }), '备注已撤销'), busy),
        e.targetMemberId === status.memberId && e.state === 'applied' &&
          button('转为本案笔记', () => run(() => call('/team/edits/apply', { action: 'convert_to_note', editId: e.id }), '已显式转为本案工作笔记（保作者来源）'), busy))))))
export function TeamPanel({ caseId, api: requestApi }) {
    const call = requestApi || api
    const [status, setStatus] = useState(null), [teamName, setTeamName] = useState(''), [myName, setMyName] = useState('')
    const [joinTeamId, setJoinTeamId] = useState(''), [joinCode, setJoinCode] = useState(''), [peerUrl, setPeerUrl] = useState('')
    const [targetMemberId, setTargetMemberId] = useState(''), [noteText, setNoteText] = useState('')
    const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
    const load = async () => {
      try { const s = await call('/team/status'); setStatus(s); if (!targetMemberId && s?.memberId) setTargetMemberId(s.memberId) }
      catch (e) { setError(e.message) }
    }
    useEffect(() => { load() }, [caseId])
    const run = async (fn, okMsg) => {
      setBusy(true); setError(''); setNotice('')
      try { await fn(); if (okMsg) setNotice(okMsg); await load() } catch (e) { setError(e.message) } finally { setBusy(false) }
    }
    const members = status?.roster?.members || [], edits = (status?.edits || []).filter((e) => !caseId || e.caseId === caseId)
    const selectedFields = new Set(status?.selectedFields || []), availableFields = status?.availableFields || []
    const toggleField = (field) => {
      const next = new Set(selectedFields)
      if (next.has(field)) next.delete(field); else next.add(field)
      run(() => call('/team/join', { action: 'fields', fields: [...next] }), '可公开字段已更新')
    }
    return h('section', { 'data-team-panel': caseId || 'global', style: { border: `1px solid ${color.border}`, borderRadius: 6, padding: 12, marginTop: 12 } },
      h('h3', { style: { margin: '0 0 8px' } }, '团队 LAN 接力与备注'),
      h('p', { style: { color: color.muted, fontSize: 12, margin: '0 0 8px' } },
        status?.trustModel || '全包接力（共享密钥仅挡队外请求，非逐人保密隔离，非端到端加密，非独立作者认证）'),
      status && h('p', { 'data-team-transport': status.transport, style: { fontSize: 12, margin: '0 0 8px' } },
        `状态：${status.joined ? `已加入 ${status.teamName}（${status.role}）` : '未加入'} · 监听：${status.listening ? `开启（${status.port}）` : '已停'} · mDNS：${status.mdnsAvailable ? '可用' : '不可用（本地回环中继）'}`),
      status?.kickedNotice && h('p', { role: 'alert', style: { color: color.danger } }, `已被移出团队：${status.kickedNotice}`),
      status?.duplicateNotice && h('p', { role: 'alert', style: { color: color.danger } }, status.duplicateNotice),
      (status?.conflicts || []).length > 0 && h('div', { 'data-team-conflicts': true, role: 'alert', style: { color: color.danger, marginBottom: 8 } },
        `检测到 ${status.conflicts.length} 条同 seq 异内容冲突，已保留本地记录待人工核对。`),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error), notice && h('p', { role: 'status' }, notice),
      !status?.joined ? renderTeamJoinForms({ teamName, setTeamName, myName, setMyName, joinTeamId, setJoinTeamId, joinCode, setJoinCode, peerUrl, setPeerUrl, busy, run, call })
        : renderTeamJoinedBody({ status, members, availableFields, selectedFields, toggleField, targetMemberId, setTargetMemberId, noteText, setNoteText, edits, caseId, busy, run, call }))
  }
export function CaseAccessPanel({ caseId, api: requestApi }) {
    const [perm, setPerm] = useState(null)
    const [principalId, setPrincipalId] = useState('')
    const [role, setRole] = useState('viewer')
    const [batchIds, setBatchIds] = useState(caseId || '')
    const [batchResults, setBatchResults] = useState([])
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const [notice, setNotice] = useState('')
    const load = async () => {
      setBusy(true); setError('')
      try {
        const res = await requestApi('/permissions/list?caseId=' + encodeURIComponent(caseId))
        setPerm(res)
      } catch (e) { setError(e.message || '加载权限失败') } finally { setBusy(false) }
    }
    useEffect(() => { if (caseId) load() }, [caseId])
    const submitBatch = async (remove) => {
      const ids = batchIds.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean)
      if (!ids.length || !principalId.trim()) { setError('请输入主体 ID 与目标案件 ID'); return }
      setBusy(true); setError(''); setNotice('')
      try {
        const items = ids.map((id) => ({ caseId: id, principalId: principalId.trim(), ...(remove ? { remove: true } : { role }) }))
        const res = await requestApi('/permissions/batch', { items })
        setBatchResults(res.results || [])
        setNotice(`批量完成：成功 ${res.succeeded ?? 0}，失败 ${res.failed ?? 0}`)
        await load()
      } catch (e) { setError(e.message || '批量授权失败') } finally { setBusy(false) }
    }
    return h('section', { 'data-case-access-panel': true, 'aria-label': '访问权限', style: { border: '1px solid var(--ds-border)', borderRadius: 6, padding: 14, margin: '12px 0' } },
      h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 } },
        h('h3', { style: { margin: 0, fontSize: 14 } }, '访问权限（所有者 / 授权人 / 批量逐案）'),
        button('刷新', load, busy)),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      notice && h('p', { role: 'status', style: { color: color.muted } }, notice),
      h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(240px,1fr))', gap: 14 } },
        h('div', { 'data-access-col-subjects': true },
          h('strong', null, '成员 / 组授权输入'),
          h('div', { style: { display: 'grid', gap: 8, marginTop: 8 } },
            h('input', { 'aria-label': '授权主体 ID', placeholder: 'principalId 或 groupId', value: principalId, onChange: (e) => setPrincipalId(e.target.value), style: control }),
            h('select', { 'aria-label': '案件权限角色', value: role, onChange: (e) => setRole(e.target.value), style: control },
              [['viewer', 'viewer（只读）'], ['assistant', 'assistant（协办）'], ['reviewer', 'reviewer（审校）'], ['owner', 'owner（所有者）']].map(([k, l]) => h('option', { key: k, value: k }, l))),
            h('textarea', { 'aria-label': '批量案件 ID', placeholder: '多个 caseId 用逗号或换行分隔', value: batchIds, onChange: (e) => setBatchIds(e.target.value), style: { ...control, minHeight: 54 } }),
            h('div', { style: { display: 'flex', gap: 8 } },
              button('授权/更新', () => submitBatch(false), busy),
              button('撤销', () => submitBatch(true), busy)))),
        h('div', { 'data-access-col-grants': true },
          h('strong', null, `当前授权（所有者：${perm?.owner?.principal ?? '未登记'}）`),
          perm?.grants?.length ? h('ul', { style: { paddingLeft: 18, margin: '8px 0' } },
            perm.grants.map((g) => h('li', { key: g.principal, 'data-grant-role': g.role }, `${g.principal} · ${g.role}${g.inherited ? '（继承只读）' : ''}`)))
            : h('p', { style: { color: color.muted } }, '暂无登记授权（单机模式或未配置团队）。'),
          batchResults.length > 0 && h('div', { 'data-batch-results': true, style: { marginTop: 8, borderTop: '1px dashed var(--ds-border)', paddingTop: 8 } },
            h('strong', { style: { fontSize: 12 } }, '逐案批量结果'),
            h('ul', { style: { paddingLeft: 18, margin: '4px 0' } },
              batchResults.map((r, i) => h('li', { key: `${r.caseId}-${i}`, 'data-batch-ok': r.ok ? 'true' : 'false' },
                `${r.caseId} · ${r.ok ? '成功 (' + r.action + ')' : '失败：' + (r.code || '') + ' ' + (r.error || '')}`)))))))
  }
const MATERIAL_DRAFT_FIELDS = [['summary', '摘要（留空清空）'], ['purposeNote', '证明目的'], ['dateFrom', '起始日期'], ['dateTo', '结束日期']]
const renderMaterialsTable = ({ items, busy, setDragId, onDropRow, onMoveRow, onEdit }) => h('table', { style: { width: '100%', borderCollapse: 'collapse' } },
  h('thead', null, h('tr', null, ['序', '大类', '立场', '类型', '当事人', '证明目的', '版本', '操作'].map((t) => h('th', { key: t }, t)))),
  h('tbody', null, items.map((m, i) => h('tr', {
    key: m.id, draggable: true, onDragStart: () => setDragId(m.id), onDragOver: (e) => e.preventDefault(), onDrop: () => onDropRow(m.id),
  },
    h('td', null, m.groupOrder), h('td', null, m.category), h('td', null, m.side), h('td', null, m.type),
    h('td', null, (m.partyIds || []).join('、')), h('td', null, m.purposeNote), h('td', null, `v${m.metadataRevision}`),
    h('td', null, h('div', { style: { display: 'flex', gap: 4, flexWrap: 'wrap' } },
      button('编辑', () => onEdit(m), busy),
      button('上移', () => onMoveRow(i, i - 1), busy || i === 0),
      button('下移', () => onMoveRow(i, i + 1), busy || i === items.length - 1)))))))
const renderMaterialEditor = ({ editing, draft, setDraft, busy, saveMeta, onCancel }) => h('div', { 'data-material-editor': editing.id, style: { border: `1px solid ${color.border}`, padding: 8, marginTop: 8 } },
  h('div', null, `编辑 ${editing.evidenceName || editing.id}（v${editing.metadataRevision}）`),
  MATERIAL_DRAFT_FIELDS.map(([k, placeholder]) => h('input', { key: k, placeholder, value: draft[k], onChange: (e) => setDraft((d) => ({ ...d, [k]: e.target.value })), style: control })),
  button('保存', saveMeta, busy), button('取消', onCancel, busy))
export function MaterialsTab({ caseId, api: requestApi } = {}) {
    const call = requestApi || api
    const [items, setItems] = useState([]), [editing, setEditing] = useState(null), [dragId, setDragId] = useState(null)
    const [draft, setDraft] = useState({ summary: '', purposeNote: '', dateFrom: '', dateTo: '' })
    const [filter, setFilter] = useState({ partyId: '', type: '', dateFrom: '', pendingOnly: false })
    const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
    const load = async () => {
      if (!caseId) return
      const qs = new URLSearchParams({ caseId })
      for (const k of ['partyId', 'type', 'dateFrom']) if (filter[k]) qs.set(k, filter[k])
      if (filter.pendingOnly) qs.set('pendingOnly', '1')
      try { setItems((await call(`/materials?${qs.toString()}`)).materials || []) } catch (e) { setError(e.message) }
    }
    useEffect(() => { load() }, [caseId, filter.partyId, filter.type, filter.dateFrom, filter.pendingOnly])
    const saveMeta = async () => {
      if (!editing) return
      setBusy(true); setError(''); setNotice('')
      try {
        const patch = Object.fromEntries(MATERIAL_DRAFT_FIELDS.map(([k]) => [k, draft[k] === '' ? null : draft[k]]))
        const res = await call('/materials/metadata', { id: editing.id, expectedMetadataRevision: editing.metadataRevision, patch })
        setNotice(res.changed ? `已更新（v${res.material.metadataRevision}）` : '零差异未升版')
        setEditing(null); await load()
      } catch (e) {
        setError(e.message)
        if (String(e.message).includes('409') || String(e.code || '').includes('conflict')) await load()
      } finally { setBusy(false) }
    }
    const reorderRows = async (from, to) => {
      if (from < 0 || to < 0 || from >= items.length || to >= items.length || from === to) return
      const list = [...items]
      list.splice(to, 0, list.splice(from, 1)[0])
      setItems(list); setDragId(null)
      try { await call('/materials/reorder', { caseId, orderedIds: list.map((x) => x.id) }); setNotice('分组顺序已保存'); await load() }
      catch (e) { setError(e.message); await load() }
    }
    const onDropRow = (targetId) => dragId && dragId !== targetId && reorderRows(items.findIndex((x) => x.id === dragId), items.findIndex((x) => x.id === targetId))
    return h('section', { 'data-materials-tab': caseId || '' },
      h('h3', null, '案件材料体系'),
      h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 } },
        [['partyId', '按当事人过滤', 'partyId'], ['type', '按类型过滤', '类型'], ['dateFrom', '起始日期', 'YYYY-MM-DD']].map(([k, aria, placeholder]) =>
          h('input', { key: k, 'aria-label': aria, placeholder, value: filter[k], onChange: (e) => setFilter((f) => ({ ...f, [k]: e.target.value })), style: control })),
        h('label', null, h('input', { type: 'checkbox', checked: filter.pendingOnly, onChange: (e) => setFilter((f) => ({ ...f, pendingOnly: e.target.checked })) }), '仅待核')),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error), notice && h('p', { role: 'status' }, notice),
      renderMaterialsTable({ items, busy, setDragId, onDropRow, onMoveRow: reorderRows, onEdit: (m) => { setEditing(m); setDraft({ summary: m.summary || '', purposeNote: m.purposeNote || '', dateFrom: m.dateFrom || '', dateTo: m.dateTo || '' }) } }),
      editing && renderMaterialEditor({ editing, draft, setDraft, busy, saveMeta, onCancel: () => setEditing(null) }))
  }
export function VolumePanel({ caseId, api: requestApi } = {}) {
    const call = requestApi || api
    const [volumes, setVolumes] = useState([])
    const [volumeNo, setVolumeNo] = useState(''), [name, setName] = useState('')
    const [localPath, setLocalPath] = useState(''), [password, setPassword] = useState('')
    const [workspaceEvId, setWorkspaceEvId] = useState('')
    const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
    const load = async () => {
      if (!caseId) return
      try {
        const res = await call(`/materials/volumes?caseId=${encodeURIComponent(caseId)}`)
        setVolumes(res.volumes || [])
      } catch (e) { setError(e.message) }
    }
    useEffect(() => { load() }, [caseId])
    const submit = async (payload, okMsg) => {
      setBusy(true); setError(''); setNotice('')
      try {
        const res = await call('/materials/volume/create', payload)
        setPassword('')
        setNotice(res.locked ? '已登记为 locked（加密 PDF 未提供密码）' : okMsg)
        await load()
      } catch (e) { setError(e.message) }
      finally { setBusy(false) }
    }
    return h('section', { 'data-volume-panel': caseId || '' },
      h('h3', null, '卷宗登记'),
      h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 } },
        h('input', { placeholder: '卷号', value: volumeNo, onChange: (e) => setVolumeNo(e.target.value), style: control }),
        h('input', { placeholder: '卷名', value: name, onChange: (e) => setName(e.target.value), style: control }),
        h('input', { placeholder: '本地 PDF 路径', value: localPath, onChange: (e) => setLocalPath(e.target.value), style: control }),
        h('input', { type: 'password', placeholder: 'PDF 密码（仅提交不回显）', value: password, onChange: (e) => setPassword(e.target.value), style: control }),
        button('登记本地 PDF', () => submit({ caseId, volumeNo, name, path: localPath, ...(password ? { password } : {}) }, '本地 PDF 卷宗已登记'), busy || !volumeNo || !name || !localPath),
        h('input', { placeholder: '已有材料 evidenceId', value: workspaceEvId, onChange: (e) => setWorkspaceEvId(e.target.value), style: control }),
        button('引用已有材料', () => submit({ caseId, volumeNo, name, evidenceId: workspaceEvId }, '工作区材料已归卷'), busy || !volumeNo || !name || !workspaceEvId)),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      notice && h('p', { role: 'status' }, notice),
      volumes.map((v) => h('div', { key: v.id, style: { border: `1px solid ${color.border}`, padding: 8, marginBottom: 6 } },
        h('strong', null, `${v.volumeNo} · ${v.name}`),
        h('ul', null, (v.items || []).map((it) => h('li', { key: it.evidenceId },
          `${it.name}（物理页:${it.physicalPages || '-'} / 卷页:${it.volumePage || 0}）`,
          it.locked && h('span', { 'data-locked-badge': true }, ' [locked]'),
          it.missingFile && h('span', { 'data-missing-badge': true, style: { color: color.danger } }, ' [缺文件]')))))))
  }
