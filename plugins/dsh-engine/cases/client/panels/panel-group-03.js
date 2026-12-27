/* Extracted panel module: panel-group-03.js */
import { CaseInterviewCrypto } from './panel-group-05.js'
import { WAPI, api, button, color, control, h, leadCell, primaryControl, statusNames, useEffect, useState } from './shared-ui.js'

async function wcall(path, body) {
    const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(WAPI + path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
    let result
    try { result = JSON.parse(response.body || '{}') } catch { throw new Error('未收到可读取的响应，请重试') }
    if (!response.ok) { const e = new Error(typeof result.error === 'string' ? result.error : result.error?.message || result.message || '操作未完成'); e.payload = result; throw e }
    return result
  }
function triggerBlobDownload(base64, contentType, filename) {
    const bytes = Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0))
    const url = URL.createObjectURL(new Blob([bytes], { type: contentType }))
    const anchor = document.createElement('a')
    anchor.href = url; anchor.download = filename
    document.body.appendChild(anchor); anchor.click(); anchor.remove()
    setTimeout(() => URL.revokeObjectURL(url), 4000)
  }
function ReviewPreviewPane({ preview, previewError, material, busy, onLoadPreview }) {
    return h('div', null,
      h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 } },
        h('h4', { style: { margin: 0, fontSize: 14 } }, '材料预览'),
        h('button', { type: 'button', onClick: onLoadPreview, disabled: busy }, '读取现材料预览')),
      previewError && h('p', { role: 'note', style: { color: color.danger } }, previewError),
      preview?.items && h('ul', { style: { listStyle: 'none', margin: 0, padding: 0, maxHeight: 260, overflow: 'auto' } }, preview.items.flatMap((item) => (item.pages || []).map((page, index) => h('li', { key: item.materialId + ':' + index, style: { borderBottom: `1px solid ${color.border}`, padding: '6px 0' } },
        h('strong', null, `${item.name} · 第 ${index + 1} 页`),
        h('pre', { style: { whiteSpace: 'pre-wrap', font: 'inherit', margin: '4px 0 0', color: color.muted, maxHeight: 80, overflow: 'auto' } }, (page.text || '').slice(0, 400) || '（无文本层）'))))),
      preview && material?.sha256 && h('p', { style: { color: color.muted, fontSize: 12 } }, `当前材料完整性 ${material.sha256.slice(0, 8)}；阅卷笔记按记录时版本对照，换版会具名提示。`))
  }
export function CaseReviewPanel({ caseId, evidence, notes, onChanged, busy }) {
    const [materialId, setMaterialId] = useState(''), [preview, setPreview] = useState(null), [previewError, setPreviewError] = useState('')
    const [noteTitle, setNoteTitle] = useState(''), [notePage, setNotePage] = useState('')
    const material = evidence.find((row) => row.id === materialId) || null
    useEffect(() => { if (materialId && !material) setMaterialId('') }, [evidence, materialId, material])
    const run = async (fn) => { setPreviewError(''); try { await fn() } catch (e) { setPreviewError(e.message) } }
    const loadPreview = () => run(async () => {
      const items = ((await wcall('/materials/jobs?caseId=' + encodeURIComponent(caseId))).jobs || []).flatMap((job) => job.items || [])
      const hit = material ? items.find((item) => item.materialId === material.id || item.name === (material.name || material.fileName)) : items[0]
      if (!hit) { setPreview(null); setPreviewError(material ? '该材料还没有解析结果；先在上方开始解析，完成后再预览。' : '本案还没有解析作业。'); return }
      const detail = await wcall('/materials/job?id=' + encodeURIComponent(hit.id ?? hit.jobId ?? ''))
      setPreview(detail.job || null)
      if (!detail.job?.items?.length) setPreviewError('解析作业还没有页文本结果。')
    })
    const createReviewNote = () => run(async () => {
      if (!material) throw new Error('先选择左侧材料，再在本页记笔记')
      const page = notePage.trim()
      await api('/workbench/case?id=' + encodeURIComponent(caseId))
      const label = noteTitle.trim() || `阅卷：${material.name || material.fileName}`
      const contentJson = JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: label + (page ? `（原第 ${page} 页）` : '') }] }] })
      await api('/notes/create', { notebookId: 'nb_' + caseId, title: label.slice(0, 100), contentJson, caseId, sourceRef: { materialId: material.id, ...(page ? { page } : {}), revision: material.sha256 || '' } })
      setNoteTitle(''); setNotePage(''); await onChanged()
    })
    const currentSha = material?.sha256 || ''
    return h('section', { 'data-case-review': true, 'aria-label': '阅卷面', style: { borderTop: `1px solid ${color.border}`, marginTop: 16, paddingTop: 14, display: 'grid', gridTemplateColumns: 'minmax(210px, 1fr) minmax(260px, 1.4fr)', gap: 16 } },
      h('div', null,
        h('h4', { style: { margin: '0 0 8px', fontSize: 14 } }, '本案材料'),
        evidence.length === 0 && h('p', { style: { color: color.muted } }, '本案还没有登记材料；先在上方登记原件。'),
        evidence.map((row) => h('div', { key: row.id, style: { padding: '6px 0', borderBottom: `1px solid ${color.border}` } },
          h('label', { style: { display: 'flex', gap: 6, alignItems: 'center' } },
            h('input', { type: 'radio', name: 'review-material', checked: materialId === row.id, onChange: () => setMaterialId(row.id), 'aria-label': '选择材料 ' + (row.name || row.fileName) }),
            h('span', null, row.name || row.fileName)),
          h('span', { style: { color: color.muted, fontSize: 12 } }, row.sha256 ? '完整性已记录' : ''))),
        h('h4', { style: { margin: '14px 0 8px', fontSize: 14 } }, '本案笔记（带原材料定位）'),
        (notes || []).length === 0 && h('p', { style: { color: color.muted } }, '本案还没有笔记。'),
        (notes || []).map((note) => h('div', { key: note.id, style: { padding: '6px 0', borderBottom: `1px solid ${color.border}` } },
          h('span', null, note.body.split('\n')[0].slice(0, 60) || '（笔记）'),
          note.sourceRef && h('span', { style: { display: 'block', color: color.muted, fontSize: 12 } },
            `定位：${note.sourceRef.materialId}${note.sourceRef.page !== undefined && note.sourceRef.page !== '' ? ' · 第 ' + note.sourceRef.page + ' 页' : ''}${note.sourceRef.revision ? ' · 记录版本 ' + String(note.sourceRef.revision).slice(0, 8) : ''}`
            + (materialId === note.sourceRef.materialId && note.sourceRef.revision && currentSha && note.sourceRef.revision !== currentSha ? ' · ⚠ 原材料已换版' : '')),
          note.sourceRef && h('button', { type: 'button', style: { marginTop: 4 }, onClick: () => { const target = evidence.find((row) => row.id === note.sourceRef.materialId); if (target) { setMaterialId(target.id); if (!preview) loadPreview() } else setPreviewError(`定位的材料（${note.sourceRef.materialId}）不在本案材料列表，可能已移出；记录版本 ${String(note.sourceRef.revision || '').slice(0, 8)}。`) } }, '回跳原材料原页'))),
        h('form', { style: { marginTop: 10, display: 'grid', gap: 6 }, onSubmit: (e) => { e.preventDefault(); createReviewNote() } },
          h('input', { value: noteTitle, onChange: (e) => setNoteTitle(e.target.value), placeholder: '笔记首句（可留空）', 'aria-label': '阅卷笔记内容', style: control }),
          h('input', { value: notePage, onChange: (e) => setNotePage(e.target.value), placeholder: '原页码（可留空）', 'aria-label': '阅卷笔记原页码', style: control }),
          h('button', { type: 'submit', disabled: busy || !material, style: control }, '在当前材料本页记笔记'))),
      h(ReviewPreviewPane, { preview, previewError, material, busy, onLoadPreview: loadPreview }))
  }
function InterviewFilesTable({ files, failed, busy, preview, onOpen, onDownload, onClosePreview }) {
    const td = (content, key) => h('td', { key, style: { padding: 8, borderBottom: `1px solid ${color.border}` } }, content)
    return h('div', null,
      h('div', { style: { overflowX: 'auto' } }, h('table', { style: { width: '100%', borderCollapse: 'collapse' } },
        h('thead', null, h('tr', null, ['编号', '文件名', '格式', '大小', '权限', '留存', '页数/失败', '操作'].map((text) => h('th', { key: text, style: { textAlign: 'left', padding: 8, color: color.muted, fontWeight: 500, borderBottom: `1px solid ${color.border}` } }, text)))),
        h('tbody', null, files.map((file) => h('tr', { key: file.number },
          td(file.number), td(file.filename), td((file.meta?.extension || file.mime || '').slice(0, 28)), td(`${file.size} 字节`),
          td(file.private ? '私有（名单/会话）' : '会话共享（仍需认证）'), td(file.persistent ? '留存成品' : '会话临时'),
          td(file.meta?.pagesError ? `失败：${file.meta.pagesError}` : file.meta?.pages != null ? String(file.meta.pages) + ' 页' : Array.isArray(file.meta?.perPage) ? `逐页 ${file.meta.perPage.filter((item) => item.ok).length}/${file.meta.perPage.length}` : '—'),
          td(h('div', { style: { display: 'flex', gap: 6 } }, button('打开', () => onOpen(file), busy, { 'aria-label': '打开 ' + file.filename }), button('下载', () => onDownload(file), busy, { 'aria-label': '下载 ' + file.filename })))))))),
      files.length === 0 ? h('p', { style: { color: color.muted, padding: '10px 0' } }, '本会话还没有登记附件。')
        : h('p', { style: { color: color.muted } }, `共 ${files.length} 件${failed ? `，其中 ${failed} 件元数据失败（列 unknown，不冒真实页数）` : ''}；列表形态的 size/path 只取首件（服务端标注 firstItemOnly），逐项见上表。`),
      preview && h('div', { 'data-interview-preview': true, style: { border: `1px solid ${color.border}`, borderRadius: 6, padding: 12, marginTop: 10 } },
        h('strong', null, preview.file.filename), h('span', { style: { color: color.muted } }, ` · ${preview.size} 字节 · 编号 ${preview.file.number}`),
        preview.text ? h('pre', { style: { whiteSpace: 'pre-wrap', font: 'inherit', marginTop: 8 } }, preview.text) : h('p', { style: { color: color.muted, marginTop: 6 } }, '二进制附件不内联预览；用「下载」取原件。' + (preview.localPath ? '（大原件本机路径：' + preview.localPath + '）' : '')),
        button('关闭预览', onClosePreview, busy)))
  }
async function pickInterviewFiles(event) {
    const list = [...(event.target.files ?? [])]
    if (!list.length) return null
    const paths = []
    for (const file of list) { const localPath = await window.dsGui.getLocalFilePath(file); if (localPath) paths.push({ name: file.name, fromPath: localPath }) }
    return paths
  }
function InterviewControls({ picked, answers, setAnswers, busy, onPick, onUpload, onSave, onReinit, onRefresh }) {
    return h('div', null,
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 10 } },
        h('input', { type: 'file', multiple: true, onChange: onPick, 'aria-label': '选择问卷附件', style: { ...control, padding: 4 } }),
        button('登记附件', onUpload, busy || !picked.length),
        picked.length ? h('span', { style: { color: color.muted } }, `待登记 ${picked.length} 件：${picked.map((item) => item.name).join('、')}`) : null),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'flex-end', marginBottom: 10 } },
        h('label', { style: { display: 'grid', gap: 4 } }, '当事人', h('input', { 'aria-label': '问卷·当事人', value: answers.当事人, style: control, onChange: (e) => setAnswers({ ...answers, 当事人: e.target.value }) })),
        h('label', { style: { display: 'grid', gap: 4 } }, '案由', h('input', { 'aria-label': '问卷·案由', value: answers.案由, style: control, onChange: (e) => setAnswers({ ...answers, 案由: e.target.value }) })),
        button('保存答案', onSave, busy), button('重置问卷', onReinit, busy), button('刷新', onRefresh, busy)))
  }
export function CaseInterviewFiles({ caseId, owner }) {
    const session = 'interview-' + caseId, actor = owner || '承办律师'
    const [files, setFiles] = useState([]), [failed, setFailed] = useState(0), [picked, setPicked] = useState([])
    const [answers, setAnswers] = useState({ 当事人: '', 案由: '' }), [revision, setRevision] = useState(null), [lease, setLease] = useState(null)
    const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false), [preview, setPreview] = useState(null)
    const run = async (fn) => { setBusy(true); setError(''); try { await fn() } catch (e) { setError(e.message) } finally { setBusy(false) } }
    const qs = 'session=' + encodeURIComponent(session) + '&actor=' + encodeURIComponent(actor)
    const loadLease = async () => { const value = await api('/interviews/leases?' + qs); setLease(value.lease); setRevision(value.lease?.revision ?? null); return value }
    const loadFiles = async () => { const value = await api('/interviews/files?' + qs); setFiles(value.files || []); setFailed(value.failed || 0) }
    useEffect(() => { // 退出/重试仍可打开：进页即读租约+当前答案快照+总表
      let active = true
      run(async () => {
        const value = await loadLease(); if (!active) return
        if (value.lease) {
          const snapshot = await api('/interviews/leases?' + qs + '&revision=' + value.lease.revision)
          if (!active) return
          if (snapshot.answers) setAnswers((prev) => ({ ...prev, ...Object.fromEntries(Object.entries(snapshot.answers).filter(([key]) => key in prev)) }))
        }
        await loadFiles()
      })
      return () => { active = false }
    }, [caseId])
    const pickFiles = async (event) => {
      const paths = await pickInterviewFiles(event); if (!paths) return
      if (!paths.length) { setError('无法取得所选文件的本机路径，请在桌面应用中选择'); return }
      setPicked(paths); setError('')
    }
    const upload = () => run(async () => {
      if (!picked.length) { setError('请先选择要上传的文件'); return }
      const value = await api('/interviews/files', { session, caseId, actor, expectedRevision: revision, files: picked })
      setPicked([]); setRevision(value.revision); setNotice(`已登记 ${value.files.length} 件附件（同会话连号）。`); await loadFiles()
    })
    const saveAnswers = () => run(async () => {
      const value = await api('/interviews/leases', { session, actor, expectedRevision: revision, action: { kind: 'answers', token: 'a-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8), answers } })
      setRevision(value.revision); setNotice('问卷答案已按版本 ' + value.revision + ' 保存；附件与旧版本快照保留。')
    })
    const reinitialize = () => run(async () => {
      const value = await api('/interviews/leases', { session, actor, expectedRevision: revision, action: { kind: 'reinitialize' } })
      setRevision(value.revision); setAnswers({ 当事人: '', 案由: '' }); setNotice(`问卷已重置（版本 ${value.revision}）；原材料 ${value.filesKept} 件与旧版本快照均未删除。`)
    })
    const openFile = (file) => run(async () => {
      const value = await api('/interviews/files/download', { session, caseId, actor, number: file.number })
      setPreview({ file, size: value.size, text: value.dataBase64 && (value.mime || '').startsWith('text') ? atob(value.dataBase64).slice(0, 400) : null, localPath: value.localPath ?? null })
    })
    const downloadFile = (file) => run(async () => {
      const value = await api('/interviews/files/download', { session, caseId, actor, number: file.number })
      if (!value.dataBase64) throw new Error('大原件沿本机路径返回：' + (value.localPath ?? ''))
      triggerBlobDownload(value.dataBase64, value.mime || 'application/octet-stream', value.filename); setNotice('已下载：' + value.filename)
    })
    return h('div', { 'data-interview-files': true },
      h('p', { style: { color: color.muted } }, '问卷会话：按 DAFile 单件/集合/列表三形态登记与打开；会话强租约内单人可写，冲突时草稿保留。'),
      h(CaseInterviewCrypto, { api, actor }),
      lease && h('p', { style: { color: color.muted } }, `当前版本 ${revision} · 租约持有者 ${lease.actor} · 至 ${new Date(lease.leaseUntil).toLocaleTimeString()}`),
      error && h('div', { role: 'alert', style: { color: color.danger, marginBottom: 8 } }, error, error.includes('租约') || error.includes('另一窗口') ? '（草稿已保留，请核对版本后重试）' : ''),
      notice && h('div', { role: 'status', style: { color: color.muted, marginBottom: 8 } }, notice),
      h(InterviewControls, { picked, answers, setAnswers, busy, onPick: pickFiles, onUpload: upload, onSave: saveAnswers, onReinit: reinitialize, onRefresh: () => run(async () => { await loadLease(); await loadFiles() }) }),
      h(InterviewFilesTable, { files, failed, busy, preview, onOpen: openFile, onDownload: downloadFile, onClosePreview: () => setPreview(null) }))
  }
const MAIL_STATUS_NAMES = { pending: '待核', confirmed: '已确认', rejected: '已驳回' }
function MailIncomingItem({ item, busy, onDownload, onDecide }) {
    const mail = item.mail
    return h('li', { style: { margin: '12px 0', padding: 10, border: `1px solid ${color.border}`, borderRadius: 6 } },
      h('strong', null, mail?.subject || '未命名邮件'),
      h('span', { style: { color: color.muted } }, ` · ${MAIL_STATUS_NAMES[item.status] || item.status} · 声明来源：${item.declaredFrom}（未认证） · 短码 ${item.alias}`),
      mail?.signatureIntegrity && h('p', { 'data-mail-signature': mail.id }, `签名完整性：${mail.signatureIntegrity} · 证书信任：${mail.certificateTrust}（未配置信任链，不推签名人法律身份）`),
      mail?.parseError && h('p', { role: 'note', style: { color: color.danger } }, '解析错误：' + mail.parseError + '（原件已保留，可用下方入口导出）'),
      h('pre', { style: { whiteSpace: 'pre-wrap', font: 'inherit', margin: '8px 0' } }, (mail?.text || '').slice(0, 400)),
      mail?.attachments?.length > 0 && h('p', { style: { color: color.muted } }, '附件：' + mail.attachments.map((row) => row.name + '（' + row.bytes + ' 字节，' + row.content_type + '）').join('、')),
      h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
        button('导出原邮件', () => onDownload(mail), busy),
        item.status === 'pending' ? button('确认采纳为问卷答案', () => onDecide(item, 'confirm'), busy, { style: primaryControl }) : null,
        item.status === 'pending' ? button('驳回', () => onDecide(item, 'reject'), busy) : null,
        item.status !== 'pending' && h('span', { style: { color: color.muted } }, `${item.decidedBy || ''} 于 ${item.decidedAt ? new Date(item.decidedAt).toLocaleString() : ''}` + (item.revisionApplied ? ` · 已写入答案版本 ${item.revisionApplied}` : ''))))
  }
function MailAliasesBlock({ aliases, form, setForm, busy, onSave, onDisable }) {
    const field = (label, key, type = 'text') => h('label', null, label, h('input', { 'aria-label': label, type, value: form[key] ?? '', onChange: (e) => setForm({ ...form, [key]: e.target.value }) }))
    return h('div', null,
      form && h('form', { 'aria-label': '短码地址表单', onSubmit: (e) => { e.preventDefault(); onSave() }, style: { border: `1px solid ${color.border}`, borderRadius: 6, padding: 12, marginBottom: 12, display: 'grid', gap: 8 } },
        field('短码（本地部分，不含@）', 'alias'), field('用途', 'purpose'), field('允许参与人（逗号分隔邮箱）', 'allowed_participants'), field('过期日期', 'expires_at', 'date'),
        h('div', { style: { display: 'flex', gap: 8 } }, h('button', { type: 'submit', style: primaryControl, disabled: busy }, '保存短码地址'), button('取消', () => setForm(null), busy))),
      h('div', { style: { overflowX: 'auto' } }, h('table', { style: { width: '100%', borderCollapse: 'collapse' } },
        h('thead', null, h('tr', null, ['短码地址', '用途', '允许参与人', '过期', '状态'].map((text) => h('th', { key: text, style: { textAlign: 'left', padding: 8, color: color.muted, fontWeight: 500, borderBottom: `1px solid ${color.border}` } }, text)))),
        h('tbody', null, aliases.map((row) => h('tr', { key: row.alias },
          h('td', { style: leadCell }, row.alias + '@（收件短码）'), h('td', { style: leadCell }, row.purpose || '—'),
          h('td', { style: leadCell }, row.allowedParticipants.join('、')), h('td', { style: leadCell }, row.expires_at ? new Date(row.expires_at).toLocaleDateString() : '不过期'),
          h('td', { style: leadCell }, row.active ? button('停用', () => onDisable(row), busy) : '已停用')))))),
      aliases.length === 0 && h('p', { style: { color: color.muted, padding: '10px 0' } }, '本案件还没有生成短码地址。'))
  }
export function CaseMailPanel({ caseId, owner }) {
    const session = 'interview-' + caseId, actor = owner || '承办律师'
    const [aliases, setAliases] = useState([]), [items, setItems] = useState([])
    const [form, setForm] = useState(null), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
    const run = async (fn) => { setBusy(true); setError(''); try { await fn() } catch (e) { setError(e.message) } finally { setBusy(false) } }
    const load = async () => {
      const [a, box] = await Promise.all([api('/mail/aliases'), api('/mail/inbox?session=' + encodeURIComponent(session))])
      setAliases(a.aliases); setItems(box.items)
    }
    useEffect(() => { run(load) }, [caseId])
    const saveAlias = () => run(async () => {
      const value = await api('/mail/aliases/save', { ...form, allowed_participants: form.allowed_participants.split(/[,;\s]+/).filter(Boolean), expires_at: form.expires_at ? Number(new Date(form.expires_at).getTime()) : undefined })
      setForm(null); await load(); setNotice('短码地址 ' + value.alias.alias + ' 已保存；发件人不在允许名单的来信保持普通邮件，不生成待核草稿。')
    })
    const disableAlias = (row) => run(async () => {
      await api('/mail/aliases/save', { ...row, allowed_participants: row.allowedParticipants, active: false })
      await load(); setNotice('短码 ' + row.alias + ' 已停用；停用后来信按普通邮件处理。')
    })
    const decide = (item, action) => run(async () => {
      const value = await api('/mail/inbox/' + action, { id: item.id, actor })
      await load(); setNotice(action === 'confirm' ? `待核草稿已确认写入问卷答案版本 ${value.revision}（键 ${value.draftKey}）。` : '待核草稿已驳回；不写入问卷答案，原邮件与附件保留可查。')
    })
    const downloadRaw = (mail) => run(async () => {
      const value = await api('/mail/export?id=' + encodeURIComponent(mail.id))
      triggerBlobDownload(value.base64, value.contentType || 'message/rfc822', value.filename); setNotice('已导出原邮件 EML：' + value.filename)
    })
    return h('div', { 'data-case-mail-panel': true },
      h('p', { style: { color: color.muted } }, '当事人回邮到案件短码地址时，邮件原样入库并挂进本问卷会话形成待核草稿；律师确认后才写入问卷答案，驳回不影响原邮件。发件地址只作声明来源，不认证真人身份。'),
      error && h('div', { role: 'alert', style: { color: color.danger, marginBottom: 8 } }, error),
      notice && h('div', { role: 'status', style: { color: color.muted, marginBottom: 8 } }, notice),
      h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 } },
        button('生成短码地址', () => setForm({ alias: '', case_id: caseId, session_id: session, purpose: '', allowed_participants: '', expires_at: '' }), busy),
        button('刷新', load, busy)),
      h(MailAliasesBlock, { aliases, form, setForm, busy, onSave: saveAlias, onDisable: disableAlias }),
      h('h3', { style: { marginTop: 18 } }, '待核草稿（未确认不进问卷答案）'),
      items.length === 0 ? h('p', { style: { color: color.muted } }, '本会话还没有回邮草稿。') : h('ul', null, items.map((item) => h(MailIncomingItem, { key: item.id, item, busy, onDownload: downloadRaw, onDecide: decide }))))
  }
export function AttentionStrip({caseId,asOf,onFilter,onJump,busy}) {
    const [data,setData]=useState(null),[error,setError]=useState(''),[loading,setLoading]=useState(false)
    const path='/workbench/attention?'+new URLSearchParams({asOf,caseId:caseId||''})
    useEffect(()=>{
      let active=true
      api(path).then(value=>{if(active)setData(value)}).catch(e=>{if(active)setError(e.message)})
      return ()=>{active=false}
    },[path])
    const more=async()=>{
      setLoading(true)
      try{
        const rows=[...data.rows]
        let page=1,remaining=data.remaining
        while(remaining){
          const next=await api(path+'&page='+(++page))
          if(next.total!==data.total||Object.keys(next.partial).join()!==Object.keys(data.partial).join())throw new Error('提醒已变动，请刷新')
          rows.push(...next.rows);remaining=next.remaining
        }
        setData({...data,rows,remaining:0})
      }catch(e){setError(e.message)}finally{setLoading(false)}
    }
    if(error)return h('p',{role:'alert'},'关注事项未核：'+error)
    if(!data)return h('p',null,'正在读取关注事项…')
    const names={node:'工作节点',deadline:'法律期限',hearing:'庭期'}
    return h('section',{'aria-label':'近期关注事项'},
      h('strong',null,caseId?'本案关注事项':'工作节点 · '+data.asOf),
      !caseId&&data.counts&&Object.entries({overdue:'逾期',today:'今日',next7:'七日内'}).map(([key,label])=>button(label+' '+data.counts[key],()=>onFilter({dueWindow:key,asOf:data.asOf}),busy,{key})),
      data.counts&&h('small',null,' 未登记或无效日期 '+data.missingDueDate+' 项'+(caseId?'':'。法律期限与庭期请进单案复核。')),
      Object.entries(data.partial).map(([key,reason])=>h('p',{key,role:'alert'},names[key]+'未核：'+reason)),
      h('details',null,h('summary',null,'可核提醒 '+data.total+' 条'),
        data.rows.map(row=>h('div',{key:row.kind+row.id,'data-source-key':row.sourceKey},button(row.due+' · '+names[row.kind]+' · '+row.caseTitle+' · '+row.title,()=>onJump(row),busy))),
        data.remaining>0&&button('其余 '+data.remaining+' 条',more,loading)))
  }
