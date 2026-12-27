import { h, Fragment, useState, useEffect, useRef, control, cardBox, homeRequest, wsRequest, PROFILE_EVENT } from './api.js'
import { McpSettings } from '../governance.js'
import { AccessPanel, CommandPermissions, ImageSettings } from './access-panel.js'
import { TeamPanel, ExternalIdentityPanel, ResourceOtpPanel } from './team-panel.js'
import { UsageAnalyticsPanel, ModelRolesPanel, ProviderManagementPanel, ServiceStatusPanel, UsageQuotaPanel } from './usage-panel.js'

const PROFILE_LABELS = { name: '姓名', role: '身份', firm: '律师事务所或单位', license: '证号', phone: '联系电话', city: '所在城市', email: '电子邮箱', wechat: '微信号' }
const PROVIDER_LABELS = { brave: 'Brave Search', tavily: 'Tavily' }
const EMPTY_MULTI_DRAFT = { name: '', role: '执业律师', firm: '', license: '', phone: '' }
const COLLAB_PROMPT = '我想修改 Juscite 的合同脱敏规则。请只按我的要求修改下面的规则清单，保留其他规则、表格结构和程序需要的字段，不修改程序代码。请返回可以直接回填并经规则页应用的完整 Markdown 内容，不要省略未修改的部分，不要用代码围栏包裹全文；最后单独说明改动和用虚构信息测试的方法。只共享规则和虚构样本，不含真实合同。我的修改要求是：【在这里填写】。以下是当前规则文件的全部内容：【在这里粘贴】。'

const profileRequest = body => wsRequest('/profile', body, '资料操作未完成')
const profileImportRequest = body => wsRequest('/profile/import', body, '旧画像导入未完成')
const preferencesRequest = body => wsRequest('/profile-preferences', body, '显示偏好未保存')
const webSearchRequest = body => wsRequest('/websearch/config', body, '网络搜索配置未保存')
const profileSubApi = (sub, body) => homeRequest('juscite-workspace/profile/' + sub, body)

export function Profile({ onSelectThread } = {}) {
  const [saved, setSaved] = useState(null), [draft, setDraft] = useState(null), [busy, setBusy] = useState(true), [notice, setNotice] = useState('')
  const avatarPicker = useRef(null)
  useEffect(() => { let live = true; profileRequest().then(v => { if (live) setSaved(v) }).catch(e => { if (live) setNotice(e.message) }).finally(() => { if (live) setBusy(false) }); return () => { live = false } }, [])
  const save = async event => {
    event.preventDefault(); setBusy(true); setNotice('')
    try { const value = await profileRequest(draft); setSaved(value); setDraft(null); setNotice('资料已保存'); window.dispatchEvent(new CustomEvent(PROFILE_EVENT, { detail: value })) }
    catch (error) { setNotice(error.message) } finally { setBusy(false) }
  }
  const p = saved?.profile
  const pickAvatar = event => {
    const file = event.target.files?.[0]; event.target.value = ''
    if (!file) return
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 524288) { setNotice('头像须为 512KiB 内的 PNG/JPEG/WebP'); return }
    const reader = new FileReader()
    reader.onload = () => { setDraft(prev => ({ ...(prev || p), avatar: String(reader.result) })); setNotice('') }
    reader.onerror = () => setNotice('头像文件读取未完成，请重试')
    reader.readAsDataURL(file)
  }
  const licLabel = role => role === '执业律师' ? '执业证号' : role === '实习律师' ? '实习证号' : '工作证号'
  return h('section', { 'data-professional-profile': '', style: { color: 'var(--ds-text)' } },
    h('h2', { style: { fontSize: 22, fontWeight: 600, marginBottom: 20 } }, '我的资料'),
    h(McpSettings, { request: homeRequest }),
    notice && h('p', { role: 'status', style: { margin: '12px 0' } }, notice),
    !p ? h('p', null, busy ? '正在读取资料…' : '资料读取失败，请重新打开设置') : h(Fragment, null,
      h('div', { style: { display: 'flex', alignItems: 'center', gap: 16, padding: 20, border: '1px solid var(--ds-border)', borderRadius: 8 } },
        saved.avatar ? h('img', { src: saved.avatar, alt: '头像', 'data-profile-avatar': 'set', style: { width: 52, height: 52, borderRadius: '50%', objectFit: 'cover', background: 'var(--ds-surface-subtle)', border: '1px solid var(--ds-border)' } })
          : h('span', { 'aria-hidden': true, 'data-profile-avatar': 'initial', style: { fontSize: 28, padding: 12, background: 'var(--ds-surface-subtle)', borderRadius: '50%' } }, p.name.slice(0, 1) || '律'),
        h('div', { style: { flex: 1 } }, h('strong', null, p.name || '尚未填写姓名'), ' · ', p.role,
          !saved.complete && h('span', { style: { marginLeft: 10, color: 'var(--ds-warning)' } }, '资料未补全'),
          h('p', { style: { color: 'var(--ds-text-muted)', marginTop: 6 } }, [p.firm, p.city, p.license].filter(Boolean).join(' · ') || '填写后用于侧栏身份、文书落款及模板占位')),
        h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
          h('button', { type: 'button', style: control, disabled: busy, onClick: () => avatarPicker.current?.click() }, '更换头像'),
          saved.avatar && h('button', { type: 'button', style: control, disabled: busy, onClick: () => setDraft(prev => ({ ...(prev || p), avatar: null })) }, '删除头像'),
          h('button', { type: 'button', style: control, disabled: busy, onClick: () => setDraft({ ...p, avatar: saved.avatar || null }) }, '编辑资料')),
        h('input', { ref: avatarPicker, type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true, 'aria-label': '选择头像文件', onChange: pickAvatar })),
      draft && h('form', { onSubmit: save, style: { marginTop: 24 } },
        h('h3', { style: { fontSize: 18, marginBottom: 12 } }, '编辑我的资料'),
        h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', gap: 16 } },
          Object.keys(PROFILE_LABELS).map(key => {
            const lbl = key === 'license' ? licLabel(draft.role) : PROFILE_LABELS[key]
            return h('label', { key, style: { display: 'flex', flexDirection: 'column', gap: 6 } }, lbl,
              key === 'role' ? h('select', { 'aria-label': PROFILE_LABELS[key], value: draft[key], style: control, onChange: e => setDraft({ ...draft, [key]: e.target.value }) }, saved.roles.map(r => h('option', { key: r }, r)))
                : h('input', { 'aria-label': lbl, value: draft[key], style: control, type: key === 'email' ? 'email' : 'text', onChange: e => setDraft({ ...draft, [key]: e.target.value }) }))
          })),
        h('p', { style: { marginTop: 16, color: 'var(--ds-text-muted)' } }, '身份决定称谓与证号标签。资料保存在本机；文书生成使用最新资料，可在具体文书中明确覆盖。头像随本次保存一并提交；保存未完成时保留原头像。'),
        h('div', { style: { display: 'flex', gap: 8, marginTop: 16 } }, h('button', { type: 'submit', disabled: busy, style: control }, busy ? '正在保存…' : '保存资料'),
          h('button', { type: 'button', disabled: busy, style: control, onClick: () => setDraft(null) }, '取消')))),
    h(LegacyProfileImport, { onImported: v => { setSaved(v); window.dispatchEvent(new CustomEvent(PROFILE_EVENT, { detail: v })) } }),
    h(DisplayPreferences), h(ImageSettings), h(WebSearchPanel), h(UsageAnalyticsPanel, { onSelectThread }), h(ModelRolesPanel), h(ProviderManagementPanel), h(ServiceStatusPanel), h(UsageQuotaPanel), h(CommandPermissions), h(AccessPanel), h(TeamPanel), h(ExternalIdentityPanel), h(ResourceOtpPanel), h(MultiProfileCard), h(OrganizationsPanel), h(OrgBrandCard))
}

export function OrganizationsPanel() {
  const [data, setData] = useState(null), [newName, setNewName] = useState(''), [notice, setNotice] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const reload = async () => { try { setData(await homeRequest('juscite-workspace/organizations')); setError('') } catch (e) { setError(e.message) } }
  useEffect(() => { void reload() }, [])
  const run = async (fn, okText) => { setBusy(true); setError(''); setNotice(''); try { await fn(); await reload(); if (okText) setNotice(okText) } catch (e) { setError(e.message) } finally { setBusy(false) } }
  const orgs = data?.organizations || []
  return h('section', { 'data-organizations-panel': true, style: cardBox },
    h('h3', { style: { fontSize: 18, fontWeight: 600 } }, '组织（多租户）'),
    h('p', { style: { color: 'var(--ds-text-muted)', marginTop: 6 } }, '一次只激活一个组织数据根；切换将保存待激活根并提示重启应用重新装配。删除仅归档指定组织根，不影响其他组织与共用法规。'),
    data?.pendingRoot && h('p', { className: 'juscite-backup-notice', 'data-org-pending-root': true }, `待激活根（重启后生效）：${data.pendingRoot}`),
    error && h('p', { role: 'alert', style: { color: 'var(--ds-danger)' } }, error),
    notice && h('p', { role: 'status' }, notice),
    h('div', { style: { display: 'flex', gap: 8, margin: '10px 0', flexWrap: 'wrap' } },
      h('input', { placeholder: '新组织名称', value: newName, onChange: e => setNewName(e.target.value), style: control }),
      h('button', { type: 'button', style: control, disabled: busy || !newName.trim(), onClick: () => run(() => homeRequest('juscite-workspace/organizations/create', { name: newName.trim() }).then(() => setNewName('')), '已创建组织') }, '创建组织'),
      h('button', { type: 'button', style: control, disabled: busy, onClick: () => { void reload() } }, '刷新')),
    h('ul', { style: { listStyle: 'none', paddingLeft: 0 } }, orgs.map(org => h('li', { key: org.id, 'data-org-row': org.id, style: { padding: '8px 0', borderTop: '1px solid var(--ds-border)', display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
      h('strong', null, org.name), h('span', null, org.active ? '（当前）' : ''), h('span', null, `状态：${org.status}`),
      org.status !== 'archived' && !org.active && h('button', { type: 'button', style: control, disabled: busy, onClick: () => run(() => homeRequest('juscite-workspace/organizations/switch', { organizationId: org.id }), '已保存待激活根，请重启应用生效') }, '切换组织（将重启）'),
      org.status === 'active' && h('button', { type: 'button', style: control, disabled: busy, onClick: () => run(() => homeRequest('juscite-workspace/organizations/request-delete', { organizationId: org.id }), '已登记删除申请与备份清单') }, '申请删除'),
      org.status === 'pending_deletion' && h('button', { type: 'button', style: control, disabled: busy, onClick: () => run(() => homeRequest('juscite-workspace/organizations/cancel-delete', { organizationId: org.id }), '已撤回删除申请') }, '撤回删除'),
      org.status === 'archived' && h('button', { type: 'button', style: control, disabled: busy, onClick: () => run(() => homeRequest('juscite-workspace/organizations/restore', { organizationId: org.id }), '已恢复组织') }, '恢复组织')))))
}

export function OrgBrandCard() {
  const [letterhead, setLetterhead] = useState(''), [logoAssetId, setLogoAssetId] = useState(''), [accentColor, setAccentColor] = useState('#334155')
  const [emailSignature, setEmailSignature] = useState(''), [previewHtml, setPreviewHtml] = useState(''), [notice, setNotice] = useState(''), [error, setError] = useState('')
  const load = async () => {
    try {
      const res = await homeRequest('juscite-workspace/organizations/brand')
      setLetterhead(res.brand?.letterhead || ''); setLogoAssetId(res.brand?.logoAssetId || '')
      setAccentColor(res.brand?.accentColor || '#334155'); setEmailSignature(res.brand?.emailSignature || ''); setPreviewHtml(res.previewHtml || '')
    } catch (e) { setError(e.message) }
  }
  useEffect(() => { void load() }, [])
  const save = async () => {
    setError(''); setNotice('')
    try {
      const res = await homeRequest('juscite-workspace/organizations/brand', { letterhead, logoAssetId, accentColor, emailSignature })
      setAccentColor(res.brand?.accentColor || '#334155'); setPreviewHtml(res.context?.emailSignatureHtml || '')
      setNotice(res.warning || '组织品牌署名已保存（离线零 CDN）')
    } catch (e) { setError(e.message) }
  }
  return h('section', { 'data-org-brand-card': true, style: cardBox },
    h('h3', { style: { fontSize: 18, fontWeight: 600 } }, '组织品牌署名（白标）'),
    error && h('p', { role: 'alert', style: { color: 'var(--ds-danger)' } }, error),
    notice && h('p', { role: 'status' }, notice),
    h('div', { style: { display: 'grid', gap: 8, maxWidth: 540 } },
      h('input', { placeholder: '律所信头（letterhead）', value: letterhead, onChange: e => setLetterhead(e.target.value), style: control }),
      h('input', { placeholder: '本地 Logo 资产 ID（禁远程 CDN URL）', value: logoAssetId, onChange: e => setLogoAssetId(e.target.value), style: control }),
      h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
        h('input', { placeholder: '强调色 #RRGGBB', value: accentColor, onChange: e => setAccentColor(e.target.value), style: control }),
        h('span', { 'aria-label': '强调色预览', style: { width: 24, height: 24, borderRadius: 4, border: '1px solid var(--ds-border)', background: /^#[\da-f]{6}$/i.test(accentColor) ? accentColor : '#334155' } })),
      h('textarea', { placeholder: '邮件署名（预览经 HTML 转义）', value: emailSignature, onChange: e => setEmailSignature(e.target.value), style: { ...control, minHeight: 60 } }),
      h('button', { type: 'button', style: control, onClick: () => { void save() } }, '保存组织署名'),
      previewHtml && h('div', { 'data-org-brand-preview': true, style: { padding: 8, border: '1px dashed var(--ds-border)', borderRadius: 4 } }, previewHtml)))
}

function MultiProfileDetails({ draft, setDraft, editingId, setEditingId, setEditingRev, busy, saveProfile, conventions, roleRouting, toggleAnnualReminder }) {
  return h(Fragment, null,
    h('form', { onSubmit: saveProfile, style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 } },
      h('input', { style: control, placeholder: '姓名', value: draft.name, required: true, onChange: e => setDraft({ ...draft, name: e.target.value }) }),
      h('select', { style: control, value: draft.role, onChange: e => setDraft({ ...draft, role: e.target.value }), 'aria-label': '角色' },
        ['执业律师', '实习律师', '法律工作者', '法务', '其他'].map(r => h('option', { key: r, value: r }, r))),
      h('input', { style: control, placeholder: '律所/单位', value: draft.firm, onChange: e => setDraft({ ...draft, firm: e.target.value }) }),
      h('input', { style: control, placeholder: '执业证号', value: draft.license, onChange: e => setDraft({ ...draft, license: e.target.value }) }),
      h('button', { type: 'submit', style: control, disabled: busy }, editingId ? '保存修订' : '新增档案'),
      editingId && h('button', { type: 'button', style: control, onClick: () => { setEditingId(null); setEditingRev(null) } }, '取消编辑')),
    conventions && h('div', { style: { marginTop: 12 } },
      h('h4', null, '律所惯例与首次配置'),
      h('p', null, `惯例文档：${conventions.documentId || '未登记'} · rev ${conventions.revision || 0} · 更新者：${conventions.updatedBy || '—'}`),
      h('label', null, h('input', { type: 'checkbox', checked: !!conventions.annualReviewReminder, onChange: toggleAnnualReminder }), ' 开启年度复核提醒（不自动改写惯例）'),
      h('p', null, `律师联系人：${roleRouting.contacts?.length ? roleRouting.contacts.map(c => c.name || c.contact).join('、') : '未配置（非律师不因默认律师跳过审批）'}`)),
    h('details', { style: { marginTop: 12 } },
      h('summary', null, 'AI 协作改规则（防泄密指导）'),
      h('p', null, '只共享规则和虚构样本，不发送真实合同、客户信息或原文映射。改完规则在 Juscite 的规则页点应用（rules apply），不要手工覆盖规则文件。试改失败可恢复旧 revision。'),
      h('blockquote', { style: { padding: 10, borderLeft: '3px solid var(--ds-border)' } }, COLLAB_PROMPT)))
}

export function MultiProfileCard() {
  const [profiles, setProfiles] = useState([]), [defaultId, setDefaultId] = useState(null), [conventions, setConventions] = useState(null)
  const [draft, setDraft] = useState(EMPTY_MULTI_DRAFT), [editingId, setEditingId] = useState(null), [editingRev, setEditingRev] = useState(null)
  const [roleRouting, setRoleRouting] = useState({ riskSummary: '', contacts: [] }), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
  const runBusy = async (fn, fallback) => { setBusy(true); setNotice(''); try { await fn() } catch (e) { setNotice(e.code === 'profile_revision_conflict' ? '版本冲突（409）：档案已被更新，已保留当前草稿，请刷新核对后再保存' : (e.message || fallback)) } finally { setBusy(false) } }
  const load = () => runBusy(async () => {
    const res = await profileSubApi('profiles')
    setProfiles(res.profiles || []); setDefaultId(res.defaultProfileId || null); setConventions(res.conventions || null); setRoleRouting(res.roleRouting || { riskSummary: '', contacts: [] })
  }, '读取多档案失败')
  const saveProfile = e => {
    e.preventDefault()
    runBusy(async () => {
      if (editingId) { await profileSubApi('profiles/update', { id: editingId, expectedRevision: editingRev, ...draft }); setNotice('已保存档案修订（旧签名快照不随改档漂移）') }
      else { await profileSubApi('profiles', draft); setNotice('已新增署名档案') }
      setEditingId(null); setEditingRev(null); setDraft(EMPTY_MULTI_DRAFT); await load()
    }, '保存档案失败')
  }
  const setAsDefault = id => runBusy(async () => { await profileSubApi('profiles/default', { id }); setNotice('已切换默认署名档案'); await load() }, '设置默认失败（原默认未更改）')
  const removeProfile = id => runBusy(async () => { await profileSubApi('profiles/delete', { id, referenced: true }); setNotice('已停用被引用档案（历史署名仍可回看）'); await load() }, '删除/停用失败')
  const toggleAnnualReminder = () => runBusy(async () => { await profileSubApi('conventions', { annualReviewReminder: !conventions?.annualReviewReminder, updatedBy: draft.name || 'user' }); await load() }, '更新提醒失败')
  return h('section', { 'aria-label': '多律师档案与律所惯例', style: { marginTop: 24, padding: 16, border: '1px solid var(--ds-border)', borderRadius: 8 } },
    h('h3', null, '多律师署名档案与律所惯例'),
    h('p', { style: { color: 'var(--ds-text-muted)' } }, '维护多个署名档案并设默认我方；历史签名快照不随改档漂移；非律师角色不被默认律师跳过审批。'),
    h('button', { type: 'button', style: control, disabled: busy, onClick: load }, '加载档案列表'),
    notice && h('p', { role: 'status' }, notice),
    profiles.map(p => h('div', { key: p.id, style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBlock: 6 } },
      h('span', null, `${p.name}（${p.role} · ${p.firm || '—'} · ${p.license || '—'} · v${p.revision}）${p.id === defaultId ? ' ⭐默认' : ''}${p.active === false ? ' [已停用]' : ''}`),
      p.active !== false && h('button', { type: 'button', style: control, disabled: busy, onClick: () => { setEditingId(p.id); setEditingRev(p.revision); setDraft({ name: p.name, role: p.role, firm: p.firm, license: p.license, phone: p.phone }) } }, '编辑'),
      p.active !== false && p.id !== defaultId && h('button', { type: 'button', style: control, disabled: busy, onClick: () => setAsDefault(p.id) }, '设为默认'),
      p.active !== false && h('button', { type: 'button', style: control, disabled: busy, onClick: () => removeProfile(p.id) }, '停用/删除'))),
    h(MultiProfileDetails, { draft, setDraft, editingId, setEditingId, setEditingRev, busy, saveProfile, conventions, roleRouting, toggleAnnualReminder }))
}

export function LegacyProfileImport({ onImported }) {
  const [raw, setRaw] = useState(''), [preview, setPreview] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const filePicker = useRef(null)
  const read = run => {
    setBusy(true); setError(''); setNotice('')
    try { const parsed = { legacy: JSON.parse(raw) }; run(parsed).catch(err => setError(err.message)).finally(() => setBusy(false)) }
    catch { setError('旧画像不是有效 JSON，请检查后重试'); setBusy(false) }
  }
  const col = (title, items, empty) => h('div', { style: { flex: 1, minWidth: 160 } }, h('strong', null, title + '（' + items.length + '）'),
    items.length ? h('ul', { style: { margin: '6px 0', paddingLeft: 18 } }, items.map((item, i) => h('li', { key: item + ':' + i, style: { overflowWrap: 'anywhere' } }, typeof item === 'string' ? item : JSON.stringify(item)))) : h('p', { style: { color: 'var(--ds-text-muted)', margin: '6px 0' } }, empty))
  return h('section', { 'data-legacy-profile-import': '', style: cardBox },
    h('h3', { style: { fontSize: 18, marginBottom: 8 } }, '导入旧画像'),
    h('p', { style: { color: 'var(--ds-text-muted)' } }, '粘贴或选择旧版画像 JSON，先预览再确认；只补本机空白字段，已填字段保留，无法识别的列不导入。旧文件本身只读，不会被改写。'),
    h('label', { style: { display: 'flex', flexDirection: 'column', gap: 6, marginTop: 12 } }, '旧画像 JSON',
      h('textarea', { 'aria-label': '旧画像 JSON', rows: 5, value: raw, placeholder: '{"name":"…","firm":"…"}', style: { ...control, width: '100%', boxSizing: 'border-box', fontFamily: 'monospace' }, onChange: e => setRaw(e.target.value) })),
    h('div', { style: { display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' } },
      h('button', { type: 'button', style: control, disabled: busy || !raw.trim(), onClick: () => read(async p => setPreview(await profileImportRequest({ ...p, preview: true }))) }, busy ? '正在预览…' : '预览'),
      h('button', { type: 'button', style: control, disabled: busy, onClick: () => filePicker.current?.click() }, '选择 JSON 文件'),
      preview && !busy && h('button', { type: 'button', style: control, disabled: busy, onClick: () => read(async p => { const v = await profileImportRequest(p); setPreview(null); setRaw(''); setNotice('已导入旧画像；只补了本机空白字段。'); onImported?.(v) }) }, '确认导入'),
      (preview || raw) && h('button', { type: 'button', style: control, disabled: busy, onClick: () => { setPreview(null); setRaw(''); setError(''); setNotice('已取消；现资料未改动。') } }, '取消'),
      h('input', { ref: filePicker, type: 'file', accept: '.json,application/json', hidden: true, 'aria-label': '选择旧画像 JSON 文件', onChange: e => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; const r = new FileReader(); r.onload = () => setRaw(String(r.result)); r.onerror = () => setError('文件读取未完成，请重试'); r.readAsText(f) } })),
    error && h('p', { role: 'alert', style: { marginTop: 12, color: 'var(--ds-danger)' } }, error),
    notice && h('p', { role: 'status', style: { marginTop: 12, color: 'var(--ds-text-muted)' } }, notice),
    preview && h('div', { style: { display: 'flex', gap: 16, flexWrap: 'wrap', marginTop: 14, borderTop: '1px solid var(--ds-border)', paddingTop: 12 } },
      col('将补入', Object.entries(preview.merged || {}).filter(([, v]) => typeof v === 'string' && v).map(([k, v]) => (PROFILE_LABELS[k] || k) + '：' + v), '没有可补入的空白字段'),
      col('保留现值（已填）', preview.skipped || [], '本机没有已填字段'),
      col('未导入（无法识别）', preview.unrecognized || [], '没有无法识别的字段')))
}

export function Identity() {
  const [profile, setProfile] = useState(null)
  useEffect(() => {
    let live = true; profileRequest().then(v => { if (live) setProfile(v.profile) }).catch(() => { if (live) setProfile(null) })
    const changed = e => setProfile(e.detail.profile); window.addEventListener(PROFILE_EVENT, changed)
    return () => { live = false; window.removeEventListener(PROFILE_EVENT, changed) }
  }, [])
  return profile?.name ? h('div', { style: { fontSize: 12, color: 'var(--ds-text-muted)', maxWidth: 220 }, title: profile.firm }, [profile.name, profile.firm, profile.city].filter(Boolean).join(' · ')) : null
}

export function DisplayPreferences() {
  const [loaded, setLoaded] = useState(null), [nickname, setNickname] = useState(''), [reviewer, setReviewer] = useState('')
  const [busyKey, setBusyKey] = useState(''), [notice, setNotice] = useState(''), [error, setError] = useState('')
  useEffect(() => { let live = true; preferencesRequest().then(v => { if (live) { const n = { nickname: v.nickname || '', contractReviewerName: v.contractReviewerName || '' }; setLoaded(n); setNickname(n.nickname); setReviewer(n.contractReviewerName) } }).catch(e => { if (live) setError(e.message) }); return () => { live = false } }, [])
  const save = async (key, value) => {
    setBusyKey(key); setNotice(''); setError('')
    try {
      const r = await preferencesRequest({ [key]: value })
      const next = { nickname: r.nickname || '', contractReviewerName: r.contractReviewerName || '' }
      setLoaded(next); setNickname(next.nickname); setReviewer(next.contractReviewerName)
      setNotice(key === 'nickname' ? '界面昵称已保存。' : '合同审查人名已保存。')
    } catch (e) { setError(e.message); setNickname(loaded?.nickname || ''); setReviewer(loaded?.contractReviewerName || '') }
    finally { setBusyKey('') }
  }
  const row = (key, label, value, setValue, testId) => h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 10 } },
    h('label', { style: { flex: '1 1 220px' } }, label, h('input', { 'aria-label': label, 'data-display-preference': testId, value, style: { ...control, display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 4 }, onChange: e => setValue(e.target.value) })),
    h('button', { type: 'button', style: control, disabled: busyKey !== '', onClick: () => { void save(key, value) } }, busyKey === key ? '正在保存…' : '保存'),
    h('button', { type: 'button', style: control, disabled: busyKey !== '', onClick: () => { void save(key, '') } }, '清空'))
  return h('section', { 'data-display-preferences': '', style: cardBox },
    h('h3', { style: { fontSize: 18, marginBottom: 8 } }, '显示偏好'),
    h('p', { style: { color: 'var(--ds-text-muted)' } }, '界面昵称只用于本机界面显示；合同审查人名在创建审查任务时随任务快照为展示标签（导出仅作显示，不作签章或审计身份）。两项各自独立保存与清空，互不覆盖。'),
    row('nickname', '界面昵称', nickname, setNickname, 'nickname'),
    row('contractReviewerName', '合同审查人名', reviewer, setReviewer, 'reviewer'),
    notice && h('p', { role: 'status', style: { marginTop: 12 } }, notice),
    error && h('p', { role: 'alert', style: { marginTop: 12, color: 'var(--ds-danger)' } }, error))
}

export function WebSearchPanel() {
  const [config, setConfig] = useState(null), [keys, setKeys] = useState({}), [busy, setBusy] = useState(false), [notice, setNotice] = useState(''), [error, setError] = useState('')
  useEffect(() => { webSearchRequest().then(v => { setConfig(v); setKeys({}) }).catch(e => setError(e.message)) }, [])
  const save = async (provider, select) => {
    setBusy(true); setNotice(''); setError('')
    try {
      const v = await webSearchRequest({ provider, ...(keys[provider] !== undefined ? { apiKey: keys[provider] } : {}), select })
      setConfig(v); setKeys(prev => ({ ...prev, [provider]: '' }))
      setNotice(select ? `已选用 ${PROVIDER_LABELS[provider] || provider}。` : `${PROVIDER_LABELS[provider] || provider} 密钥已保存（不回显）。`)
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  const rateText = r => r.configured ? `本分钟 ${r.rate.used}/${r.rate.max} 次${r.rate.waiting > 0 ? `，${r.rate.waiting} 个请求在等待窗口` : ''}` : '未配置密钥，工具具名不可用'
  return h('section', { 'data-web-search-settings': '', style: cardBox },
    h('h2', { style: { fontSize: 20, fontWeight: 600 } }, '网络搜索'),
    h('p', { style: { marginTop: 8, color: 'var(--ds-text-muted)' } }, '搜索词先经你确认才发往所选服务商；密钥保存在本机凭据保管，不回显、不落日志。搜索结果来自公开网页，未经核实。'),
    notice && h('p', { role: 'status', style: { marginTop: 12 } }, notice),
    error && h('p', { role: 'alert', style: { marginTop: 12, color: 'var(--ds-danger)' } }, error),
    !config ? h('p', { style: { marginTop: 12, color: 'var(--ds-text-muted)' } }, '正在读取网络搜索状态…')
      : h(Fragment, null, ['brave', 'tavily'].map(provider => {
        const row = (config.providers || []).find(item => item.name === provider) || { configured: false, rate: { used: 0, max: 30, waiting: 0 } }
        return h('div', { key: provider, style: { marginTop: 16, display: 'flex', flexDirection: 'column', gap: 8 } },
          h('label', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
            h('input', { type: 'radio', name: 'web-search-provider', 'aria-label': `选用 ${PROVIDER_LABELS[provider]}`, checked: config.provider === provider, disabled: busy || !row.configured, onChange: () => { void save(provider, true) } }),
            h('strong', null, PROVIDER_LABELS[provider]), h('span', { style: { color: 'var(--ds-text-muted)', fontSize: 12 } }, row.configured ? '已配置 · ' + rateText(row) : rateText(row))),
          h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
            h('input', { type: 'password', 'aria-label': `${PROVIDER_LABELS[provider]} API 密钥`, placeholder: row.configured ? '已保存（输入新值可替换）' : '输入 API 密钥', value: keys[provider] || '', autoComplete: 'off', style: { ...control, flex: 1 }, onChange: e => setKeys(prev => ({ ...prev, [provider]: e.target.value })) }),
            h('button', { type: 'button', style: control, disabled: busy || !(keys[provider] || '').trim(), onClick: () => { void save(provider, false) } }, '保存密钥')))
      })))
}
