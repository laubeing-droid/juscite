import React from 'react'
import { extractCaseCitations } from '../upstream/authority-extract.mjs'

const { createElement: h, useState, useRef, useEffect, useMemo } = React
const base = '/v1/dsh/plugin-api/api/juscite-'
const button = (label, onClick, disabled = false) => h('button', { type: 'button', onClick, disabled }, label)
const row = (...children) => h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', margin: '8px 0' } }, ...children)
const panel = (title, ...children) => h('section', { style: { borderTop: '1px solid #89969755', paddingBlock: 12 } }, h('h3', { style: { margin: 0 } }, title), ...children)
const display = data => data && h('pre', { style: { fontSize: 13, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 320, overflow: 'auto' } }, JSON.stringify(data, null, 2))
const states = { queued: '待抓取', running: '抓取中', failed: '失败', cancelled: '已取消', fetched: '已收原件，待核验' }
const checkbox = (label, checked, onChange) => h('label', null, h('input', { type: 'checkbox', checked, onChange: e => onChange(e.target.checked) }), label)
const toggle = (entries, set, key, label) => checkbox(label, entries.includes(key), yes => set(yes ? [...entries, key] : entries.filter(k => k !== key)))

export function AuthorityPage({ runtimeRequest, caseId = '' }) {
  const [matter, setMatter] = useState(caseId)
  return h('div', { style: { height: '100%', overflow: 'auto', padding: 20, boxSizing: 'border-box' } },
    h('h2', { style: { marginTop: 0 } }, '权威引文'),
    h('p', null, '在本机识别引文。命中只能帮助定位原文，仍需核对版本、适用范围与效力。'),
    h('label', null, '案件 ID ', h('input', { value: matter, placeholder: '可留空，仅做本地抽取', onChange: e => setMatter(e.target.value) })),
    h(Workspace, { key: matter, caseId: matter.trim(), runtimeRequest }))
}

function CourtListenerSection({ form, setForm, field, status, setStatus, result, setResult, api, run }) {
  const pass = useRef(null), file = useRef(null)
  const configure = change => run(async () => { setStatus(await api('cl_configure', change)); setResult(null) })
  const cl = (name, offset = 0) => run(async () => {
    setResult(null)
    const ids = (form.ids || '').split(',').map(Number)
    const data = name === 'search' ? { query: form.query, court: form.court } : name === 'get_cases' ? { clusterIds: ids } : name === 'verify_citations' && !form.quote ? { citation: form.query } : { clusterId: ids[0], opinionId: Number(form.opinion), quote: form.quote, offset }
    setResult(await api('cl_' + name, { ...data, publicConfirmed: form.consent === true }))
    setStatus(await api('cl_status'))
  })
  return panel('CourtListener · 美国判例',
    h('p', null, status ? [(status.configured ? '密钥已保存' : '无密钥'), status.enabled ? '已启用' : '已停用', status.reachable === null ? '未测连通' : status.reachable ? '上次已连接' : '连接失败', status.bulkInstalled ? '本地索引可用' : '未装索引', status.code].filter(Boolean).join(' · ') : '正在读取连接状态'),
    row(h('input', { type: 'password', ref: pass, autoComplete: 'off', placeholder: '仅存入系统钥匙串' }),
      button('保存密钥', () => { const token = pass.current.value; pass.current.value = ''; return configure({ token })() }),
      button(status?.enabled ? '停用' : '启用', () => configure({ enabled: !status?.enabled })()),
      button('清除密钥', () => configure({ clear: true })())),
    row(field('query', '公开引文或检索词', '345 U.S. 123'), field('court', '法院', 'scotus')),
    row(field('ids', '案件簇 ID', '多个用英文逗号分隔'), field('opinion', '意见 ID'), field('quote', '本机查找原句')),
    checkbox('确认上述引文、检索词或 ID 公开，允许发送至 CourtListener。引句留在本机。', !!form.consent, v => setForm({ ...form, consent: v })),
    row(button('检索判例', cl('search')), button('查元数据', cl('get_cases')), button('读意见正文', cl('read_case')), button('本机查句', cl('find_in_case')), button('核对引文或引句', cl('verify_citations')), result?.next != null && button('续读正文', cl('read_case', result.next))),
    display(result),
    h('details', null, h('summary', null, '安装公开判例索引（本机）'),
      h('p', null, '每次最多 5000 条。选择 JSON 数组，字段为 volume、reporter、page 字符串及 cluster_id 整数。索引不含判决正文。'),
      h('input', { type: 'file', accept: '.json', ref: file }),
      button('确认仅含公开引文并导入', run(async () => {
        const source = file.current.files[0]
        if (!source || source.size > 800000) throw Error('请选择 800 KB 以内的索引分片')
        setResult(await api('cl_bulk', { rows: JSON.parse(await source.text()), publicConfirmed: true }))
        setStatus(await api('cl_status'))
      }))))
}

function Workspace({ caseId, runtimeRequest }) {
  const [form, setForm] = useState({ text: '', query: '', offset: 0 }), [candidates, setCandidates] = useState([]), [selected, setSelected] = useState([])
  const [queue, setQueue] = useState(null), [checked, setChecked] = useState([]), [reminder, setReminder] = useState(null)
  const [info, setInfo] = useState(null), [status, setStatus] = useState(null), [result, setResult] = useState(null)
  const [notice, setNotice] = useState(''), [pending, setPending] = useState(false), target = useRef(null)
  const preview = useMemo(() => extractCaseCitations(form.text, form.offset), [form.text, form.offset])
  const field = (key, label, placeholder = '', type = 'text') => h('label', null, label, ' ', h('input', { value: form[key] || '', placeholder, type, onChange: e => { setForm({ ...form, [key]: e.target.value, consent: false }); setResult(null) } }))
  const request = async (path, body) => { const res = await runtimeRequest(base + path, body ? 'POST' : 'GET', body ? JSON.stringify(body) : undefined); const v = JSON.parse(res.body || '{}'); if (!res.ok || v.ok === false) throw Error(v.code || '服务暂不可用'); return v }
  const api = (action, data = {}) => request('legal/authorities', { action, ...data }), local = (action, data) => api(action, { caseId, ...data })
  const run = fn => async () => { setNotice('处理中…'); try { await fn(); setNotice('操作完成') } catch (e) { setNotice(e.message) } }
  const reload = async (offset = 0) => { setQueue(await local('list', { offset })); setChecked([]); setReminder(await request('butler/authority-reminder?caseId=' + encodeURIComponent(caseId)).catch(() => null)) }
  useEffect(() => { run(async () => setStatus(await api('cl_status')))() }, [])
  const processQueue = action => run(async () => { setPending(action === 'claim'); try { await local(action, { keys: checked, snapshot_date: form.snapshot_date, release_point: form.release_point }) } finally { setPending(false); await reload(queue.offset) } })
  return h(React.Fragment, null,
    h('p', { role: 'status', style: { position: 'sticky', top: 0, background: 'Canvas', color: 'CanvasText' } }, notice),
    panel('从文书抽取',
      row(field('originalId', '原件 ID'), field('revision', '修订号'), field('asOf', '法规时点', '', 'date')),
      h('textarea', { style: { width: '100%', minHeight: 100 }, maxLength: 500000, placeholder: '粘贴文书原文，仅在本机解析', value: form.text, onChange: e => { setForm({ ...form, text: e.target.value, offset: 0 }); setCandidates([]); setSelected([]) } }),
      row('美国引文预览 · 本页 ' + preview.coverage.checked + ' / 共 ' + preview.coverage.detected + ' 种', button('上一批', () => setForm({ ...form, offset: Math.max(0, form.offset - 20) }), !form.offset), button('下一批', () => setForm({ ...form, offset: preview.coverage.next }), preview.coverage.next === null)),
      h('div', null, preview.items.map(x => x.raw + ' × ' + x.count).join(' · ')),
      row(checkbox('同时查中文法规存在性', !!form.checkChinese, v => setForm({ ...form, checkChinese: v })),
        button('抽取全文候选', run(async () => { const { text, originalId, revision, checkChinese, asOf } = form; setCandidates((await local('extract', { text, originalId, revision, checkChinese, asOf })).items); setSelected([]) }), !form.text)),
      h('div', { style: { maxHeight: 320, overflow: 'auto' } }, candidates.map((r, i) => h('div', { key: i }, toggle(selected, setSelected, i, r.raw_text + ' · ' + r.key + ' · ' + (r.version || r.detection_tier) + ' · ' + r.start + '–' + r.end + ' · 待核'), display(r.existence)))),
      row('共 ' + candidates.length + ' 处', button('加入案件缺源队列', run(async () => { await local('enqueue', { keys: selected.map(i => candidates[i].key) }); await reload() }), !caseId || !selected.length))),
    panel('案件命名空间与平行引文',
      row(field('prefix', '前缀'), field('title', '名称'), field('version', '版本'), field('aliases', '别名', '逗号分隔'), field('abbreviations', '缩写', '逗号分隔'), field('kind', '文种'), field('jurisdiction', '辖区')),
      row(button('保存人工别名', run(async () => { const { prefix, title, version, aliases, abbreviations, kind, jurisdiction } = form; setInfo(await local('manual', { namespaces: [{ prefix, title, version, kind, jurisdiction, abbreviations: (abbreviations || '').split(/[,，]/).filter(Boolean), aliases: (aliases || '').split(/[,，]/).filter(Boolean) }] })) }), !caseId || !form.prefix), button('重载基线', run(async () => setInfo(await local('reload'))), !caseId), button('查看登记', run(async () => setInfo(await local('registry'))), !caseId)),
      row(field('a', '引文键'), field('b', '等价键'), button('确认等价', run(async () => setInfo(await local('manual', { pairs: [{ a: form.a, b: form.b }] }))), !caseId || !form.a || !form.b), button('查等价键', run(async () => setInfo(await local('resolve', { key: form.a }))), !caseId || !form.a)), display(info)),
    panel('缺源发现队列',
      row(button('刷新队列', run(() => reload()), !caseId), reminder?.due && button('管家提醒 · 待抓 ' + reminder.queued + ' · 失败 ' + reminder.failed, () => target.current.scrollIntoView())),
      row(field('release_point', 'USC 发布点', '119/95'), field('snapshot_date', 'CFR 快照日', '', 'date')),
      h('div', { ref: target }, queue?.items.map(item => h('div', { key: item.key }, toggle(checked, setChecked, item.key, item.key + ' × ' + item.mentions + ' · ' + states[item.state]), item.attempts.length > 0 && h('details', null, h('summary', null, '来源与尝试记录'), display(item.attempts))))),
      queue && row('共 ' + queue.total + ' 键', button('上页', run(() => reload(queue.offset - 10)), !queue.offset), button('下页', run(() => reload(queue.next)), queue.next === null), button('抓取选定官方原件', processQueue('claim'), pending || !checked.length), button('取消选定任务', processQueue('cancel'), !checked.length), button('重新排队', processQueue('reset'), pending || !checked.length))),
    h(CourtListenerSection, { form, setForm, field, status, setStatus, result, setResult, api, run }))
}
