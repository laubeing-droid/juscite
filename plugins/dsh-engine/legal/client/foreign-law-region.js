/** ForeignLawRegion extracted from legal-client.js. */
import React from 'react'

const h = React.createElement
const box = { display: 'grid', gap: 10, padding: 16, border: '1px solid var(--ds-border,#d8dfe6)', borderRadius: 10 }
const grid = { display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))' }
const translated = (orig, trans) => h('div', { style: grid },
  h('div', { style: { whiteSpace: 'pre-wrap' } }, h('strong', null, '原文'), '\n', orig || '原文缺失'),
  h('div', { style: { whiteSpace: 'pre-wrap' } }, h('strong', null, 'AI 译文 · 非权威原文'), '\n', trans || '暂无译文'))

function ForeignVerifySection({ form, update, field, button, busy, current, active, request, setReport, setCurrent, setNotice, setForm, report }) {
  const draft = { caseId: form.caseId, documentId: form.documentId, revision: Number(form.revision) }
  return h(React.Fragment, null,
    h('section', { style: box }, h('h2', null, '核验主张与回查底稿'),
      h('div', { style: grid }, field('caseId', '案件 ID'), field('documentId', '底稿 ID'), field('revision', '底稿版本', 'number'), field('model', '模型 ID')),
      h('textarea', { 'aria-label': '底稿原句', placeholder: '粘贴底稿原句，按分号或换行拆分要件', value: form.claim, disabled: busy, onChange: e => update('claim', e.target.value) }),
      h('label', null, h('input', { type: 'checkbox', disabled: busy, checked: form.consent, onChange: e => update('consent', e.target.checked) }), '同意本次将主张和所选条文原文经审查发给模型。不勾选仅本地回查。'),
      button('按指定版本核验', async () => {
        const operation = crypto.randomUUID(); active.current = operation
        const { country, lawId, language, version, materialRevision, no, dupIndex, source, paragraph, asOf } = current
        const result = await request('verify', { ...draft, operation, articleRef: { country, lawId, language, version, materialRevision, no, dupIndex, source, paragraph, asOf }, claim: form.claim, model: form.model, consent: form.consent })
        setReport(result); setNotice(result.error || ''); setForm({ ...form, consent: false, reportId: result.id || '' })
      }, !current?.anchor || !form.claim),
      busy && h('button', { type: 'button', onClick: () => { if (active.current) void request('cancel', { operation: active.current }).catch(e => setNotice(e.message)) } }, '取消核验'),
      field('reportId', '报告编号'),
      button('回定位报告原文', async () => { const v = await request('report', { ...draft, id: form.reportId }); setReport(v.saved); setCurrent(v.article); setNotice(v.article.error || '') }, !form.reportId)),
    report?.id && h('section', { style: box }, h('h2', null, report.opinion), h('p', null, report.id + ' · ' + report.checkedAt + ' · ' + report.status),
      h('p', null, report.issues.join(' · ')),
      report.judgments.map(item => h('article', { key: item.index }, h('b', null, item.element + ' · ' + item.decision), item.votes.map(v => h('p', { key: v.round }, v.decision + ' ' + v.quote)))),
      h('details', null, h('summary', null, '核验轨迹'), h('pre', { style: { whiteSpace: 'pre-wrap' } }, JSON.stringify({ trace: report.trace, votes: report.votes }, null, 2)))))
}

export function ForeignLawRegion({ runtimeRequest }) {
  const [form, setForm] = React.useState({ country: '', title: '', source: '', asOf: '', article: '', paragraph: '', claim: '', consent: false })
  const [countries, setCountries] = React.useState([]), [found, setFound] = React.useState(null), [current, setCurrent] = React.useState(null)
  const [report, setReport] = React.useState(null), [notice, setNotice] = React.useState(''), [busy, setBusy] = React.useState(false)
  const [authorized, setAuthorized] = React.useState(false), [file, setFile] = React.useState(null), active = React.useRef()
  const request = async (action, body = {}) => {
    const res = await runtimeRequest('/v1/dsh/plugin-api/api/juscite-legal/foreign/' + action, 'POST', JSON.stringify(body))
    const value = JSON.parse(res.body)
    if (!res.ok || !value.ok) throw new Error(value.error || value.message || '读取失败')
    return value
  }
  const run = async work => { setBusy(true); setNotice(''); try { await work() } catch (e) { setNotice(e.message) } finally { active.current = null; setBusy(false) } }
  const loadCountries = async () => setCountries((await request('countries')).available)
  React.useEffect(() => { void run(loadCountries); return () => { if (active.current) void request('cancel', { operation: active.current }).catch(e => setNotice(e.message)) } }, [])
  const reset = () => { setFound(null); setCurrent(null); setReport(null) }
  const update = (key, value) => {
    if (['country', 'article', 'paragraph', 'title', 'keyword', 'source', 'asOf'].includes(key)) reset()
    if (key !== 'consent') { setReport(null); setForm({ ...form, [key]: value, consent: false }) } else setForm({ ...form, consent: value })
  }
  const field = (key, label, type = 'text') => h('label', { style: { display: 'grid', gap: 4 } }, label, h('input', { type, value: form[key] || '', disabled: busy, onChange: e => update(key, e.target.value) }))
  const button = (label, work, off = false) => h('button', { type: 'button', disabled: off || busy, onClick: () => run(work) }, label)
  const search = async page => { setCurrent(null); setReport(null); const r = await request('search', { country: form.country, title: form.title, keyword: form.keyword, source: form.source, article: form.article, asOf: form.asOf, page }); setFound(r); setNotice(r.error || '') }
  const open = async (law, a = {}) => { const r = await request('read', { country: law.country, source: law.source, language: law.language, lawId: law.lawId, version: law.version, materialRevision: law.materialRevision, article: a.no || form.article, dupIndex: a.dupIndex, paragraph: form.paragraph, asOf: form.asOf }); setCurrent(r); setReport(null); setForm({ ...form, consent: false }); setNotice(r.error || '') }
  return h('main', { 'aria-label': '域外法查明', style: { display: 'grid', gap: 16, padding: 24, overflow: 'auto', maxHeight: '100%', overflowWrap: 'anywhere' } },
    h('h1', null, '域外法查明'), h('p', null, '仅列已安装的法域。检索无结果不代表法律不存在。条文可定位不代表主张获支持，效力须独立核查。'),
    h('details', { style: box }, h('summary', null, '导入获准公开法源'), h('p', null, '选择 CALR 法规 JSON，按同来源、法域、法规、版本及语种刷新。请勿导入案件或私人材料。'),
      h('input', { type: 'file', accept: '.json', disabled: busy, onChange: e => { setFile(e.target.files[0]); setAuthorized(false) } }),
      h('label', null, h('input', { type: 'checkbox', checked: authorized, onChange: e => setAuthorized(e.target.checked) }), '确认已获授权并仅含公开法规'),
      button('导入索引', async () => { const data = JSON.parse(await file.text()); const res = await request('import', { publicAuthorized: true, laws: Array.isArray(data) ? data : data.laws || [data] }); reset(); await loadCountries(); setNotice('已导入 ' + res.receipts.length + ' 部法规'); setAuthorized(false) }, !file || !authorized)),
    h('section', { style: box }, h('div', { style: grid },
      h('label', null, '法域 ', h('select', { value: form.country, disabled: busy, onChange: e => update('country', e.target.value) }, h('option', { value: '' }, '明确选择法域'), countries.map(c => h('option', { key: c.country, value: c.country }, c.name + ' · ' + c.country)))),
      h('label', null, '法源 ', h('select', { value: form.source, disabled: busy, onChange: e => update('source', e.target.value) }, h('option', { value: '' }, '已安装'), ...['CALR', 'public', 'BARLC'].map(n => h('option', { value: n, key: n }, n)))),
      field('title', '法规名称'), field('keyword', '原文检索词'), field('article', '条号'), field('paragraph', '款号'), field('asOf', '核验时点', 'date')),
      button('查询法源', () => search(1), !form.country && form.source !== 'BARLC'),
      found?.items?.map(l => h('article', { key: l.materialId, style: box }, h('strong', null, [l.country, l.title, l.version, l.language, l.source, l.near ? '近似标题，须确认' : ''].join(' · ')), h('div', null, [l.lawId, l.coverage, l.error, ...l.gaps].filter(Boolean).join(' · ')), h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } }, l.articles.length ? l.articles.map(a => h('span', { key: a.no + '-' + a.dupIndex }, button('确认并读 ' + a.noLabel + ' #' + a.dupIndex, () => open(l, a)))) : button('查看覆盖情况', () => open(l))))),
      found?.total > 10 && h('div', null, button('上一页', () => search(found.page - 1), found.page === 1), ' ' + found.page + ' / ' + Math.ceil(found.total / 10) + ' ', button('下一页', () => search(found.page + 1), found.page * 10 >= found.total))),
    notice && h('p', { role: 'status' }, notice),
    current && h('section', { style: box }, h('h2', null, current.citation || current.title || current.error), h('div', null, [current.sourceUrl, current.coverage, current.effectiveDate, current.asOf, ...(current.gaps || [])].filter(Boolean).join(' · ')), translated(current.original, current.translation), [current.before, current.after].map((a, i) => a && h('details', { key: i }, h('summary', null, (i ? '下一条 ' : '上一条 ') + a.noLabel), translated(a.original, a.translation)))),
    h(ForeignVerifySection, { form, update, field, button, busy, current, active, request, setReport, setCurrent, setNotice, setForm, report }))
}
