import React, { useEffect, useRef, useState } from 'react';

const h = React.createElement;
const labels = {
  draft: '待核草稿', completed: '已生成', full_text_required: '仅有目录', indexing: '等待索引', no_hits: '未命中',
  running: '正在生成', interrupted: '已中断', failed: '失败', cancelled: '已停止', timeout: '已超时', unindexed: '未蒸馏', empty: '未命中', matched: '有命中',
  privacy_unavailable: '脱敏预览不可用，仅可本地核对', model_unavailable: '模型未完成，已保留来源和草稿',
  box: '原块框', page: '原页', paragraph: '段落', line: '行', document: '文档', summary: '归纳页',
};
const PROFILE_FIELDS = {
  purpose: '用途', jurisdiction: '法域', maintainer: '维护人', checkedAt: '核验日期',
  source: '来源或外部链接', author: '作者', number: '文号或案号', effectiveDate: '施行日期', court: '法院', topic: '观点主题',
};
const rowStyle = { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' };
const label = (v) => labels[v] || v;
const button = (text, onClick, disabled = false) => h('button', { type: 'button', onClick, disabled }, text);
const pre = (text) => h('pre', { style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 330, overflow: 'auto', padding: 8 } }, text);
const field = (value, set, placeholder) => h('input', { value, placeholder, 'aria-label': placeholder, onChange: (e) => set(e.target.value) });
const toggle = (xs, set, id) => h('input', { type: 'checkbox', checked: xs.includes(id), onChange: () => set(xs.includes(id) ? xs.filter((x) => x !== id) : [...xs, id]) });

export default function Questions({ api, initialCase }) {
  const [cases, setCases] = useState([]);
  const [id, select] = useState(initialCase || '');
  const [error, report] = useState('');
  useEffect(() => {
    let live = true;
    if (initialCase) select(initialCase);
    api('/qa', { action: 'cases' }).then((r) => { if (live) setCases(r.cases); }, (e) => { if (live) report(e.message); });
    return () => { live = false; };
  }, [initialCase]);
  return h('section', { 'data-kb-questions': '', style: { padding: '10px 4px', lineHeight: 1.8, overflowWrap: 'anywhere' } },
    h('strong', null, '案卷问答与多库引文'), error && h('p', { role: 'alert' }, error),
    h('select', { 'aria-label': '问答案卷', value: id, onChange: (e) => select(e.target.value) }, h('option', { value: '' }, '选择本案'),
      cases.map((c) => h('option', { key: c.id, value: c.id }, c.title + ' · ' + c.id))),
    id && h(Panel, { api, key: id, caseId: id }));
}

function ScopeSelector({ busy, data, files, profile, setProfile, filter, setFilter, ids, setIds, scan, library, group, groupId, setGroup, wikiIds, setWiki, priority, setPriority, name, setName, note, setNote, refresh, act, qa, report, show, next, changeGroup, setFiles, setScan }) {
  return h('fieldset', { disabled: busy }, h('legend', null, '1 · 明确选择材料和资料库'),
    button('刷新清单', refresh), button('扫描本案文件', () => act(async () => { const r = await qa('refresh'); return () => setFiles(r.items); })),
    files.map((f) => h('div', { key: f.document }, f.path, ' · ', f.revision, button('解析', () => act(async () => { const r = await qa('parse', f); return () => report('作业 ' + r.jobId + ' · ' + r.status + '，完成后请刷新清单'); })))),
    h('details', null, h('summary', null, '本次登记信息（人工填写，缺失字段留空）'),
      h('div', { style: rowStyle }, h('select', { 'aria-label': '材料性质', value: profile.kind || '', onChange: (e) => setProfile({ ...profile, kind: e.target.value }) },
        h('option', { value: '' }, '待分类'), ['法规', '判例', '观点', '企业制度', '制度目录', '培训建议', '律师参考清单', '个人稿', '员工档案'].map((v) => h('option', { key: v }, v))),
      Object.entries(PROFILE_FIELDS).map(([k, lbl]) => h('label', { key: k }, field(profile[k] || '', (v) => setProfile({ ...profile, [k]: v }), lbl))))),
    data.items.map((i) => h('div', { key: i.document }, i.title, ' · ', i.revision, button('登记到问答', () => act(async () => { await qa('publish', { ...i, profile }); setProfile({}); return refresh; })))),
    field(filter, (v) => { setFilter(v); setIds([]); setScan(null); show(null); }, '筛选来源、用途、法域、维护人、版本或日期'),
    data.documents.filter((d) => [d.title, d.revision, ...Object.values(d.profile)].join(' ').includes(filter)).map((d) => h('div', { key: d.id }, h('label', null, toggle(ids, (x) => { setIds(x); setScan(null); show(null); }, d.id), d.title, ' · ', Object.values(d.profile).join(' / '), ' · ', d.revision, ' · ', d.status, ' · ', d.chunks, ' 块'))),
    button('连续读选件', () => next(), !ids.length),
    scan && h('div', null, scan.coverage.consumed + '/' + scan.coverage.total + ' 块 · ' + (scan.coverage.complete ? '已读至末尾' : '未完整'),
      pre(scan.items.map((i) => i.title + ' @ ' + i.sourceRevision + ' · ' + i.seq + '\n' + i.content).join('\n')), scan.cursor && button('下一批', () => next(scan.cursor))),
    h('p', null, '本机 KS · 多库或组检索。优先级只影响检索顺序。'),
    h('select', { value: groupId, 'aria-label': '资料库组', onChange: (e) => { const g = library.groups.find((i) => i.id === e.target.value); setGroup(g?.id || ''); setWiki(g?.members || []); setName(g?.name || ''); setNote(g?.note || ''); show(null); } },
      h('option', { value: '' }, '直接选择资料库'), library.groups.map((g) => h('option', { key: g.id, value: g.id }, g.name))),
    library.items.map((i) => h('div', { key: i.wiki_id }, h('label', null, toggle(wikiIds, (x) => { setWiki(x); show(null); }, i.wiki_id), i.name, ' · ', i.status), h('label', null, toggle(priority, setPriority, i.wiki_id), '优先'))),
    h('div', { style: rowStyle }, field(name, setName, '组名'), field(note, setNote, '说明'), button('新建空组', () => changeGroup('create'), !!group),
      group?.editable && button('改名与说明', () => changeGroup('rename')), group?.editable && button('更新组成员', () => changeGroup('members')),
      group?.editable && button('删除组', () => { if (window.confirm('仅删除此组，保留各资料库？')) changeGroup('delete'); })),
    group && h('p', null, '检索采用已保存的组成员及当前权限。变更后请先更新组成员。'));
}

function MessageView({ message, selected, setSelected, busy, confirmed, confirm, running, answer, setAnswer, view, act, qa, show, submit, report }) {
  if (!message) return null;
  return h('div', null, h('p', null, label(message.status), ' · ', label(message.warning || message.error) || message.binding.label),
    h('p', null, message.query, ' · 仅所选范围，候选不表示已查全或法律意见。'),
    message.collections.map((c) => h('p', { key: c.wiki_id }, c.name + ' @ ' + c.version + ' · ' + label(c.state) + ' · ' + c.hits.length + ' 条')),
    message.sources.map((s, i) => h('details', { key: s.id }, h('summary', null, '来源 ' + (i + 1) + ' · ' + s.title + ' @ ' + s.sourceRevision + ' · ' + label(s.precision)),
      s.kind === 'wiki' && h('p', null, [s.collection, s.book, s.author, s.page, s.edition, s.type, s.maintainer, s.path].filter(Boolean).join(' · '), ' · wiki 归纳，不代表作者本人。效力未知，时点待查，观点待核。'),
      s.profile && h('p', null, [s.type, s.maintainer, s.profile.jurisdiction, s.profile.purpose, s.profile.source, ...Object.values(s.fields || {}), s.versionStatus === 'updated_or_deleted' ? '旧版 · 引用待复核' : ''].filter(Boolean).join(' · ')),
      pre(s.text),
      s.archiveId && ['法规', '判例', '企业制度', '律师参考清单'].includes(s.type) && s.maintainer && s.profile.checkedAt && h('label', null, toggle(selected, setSelected, s.id), '此条已人工审定，选入本机包'),
      button('回到原件', () => view(s), busy),
      s.archiveId && button('删除此版引用留存', () => { if (window.confirm('删除此回答引用的技术储备原型本？同版引文将无法回跳。')) act(async () => { await qa('forget', { messageId: message.id, citationId: s.id }); const r = await qa('get', { messageId: message.id }); return () => show(r.message); }); }, busy))),
    selected.length > 0 && button('导出选定审定条目（仅本机，不共享）', () => act(async () => {
      const pkg = await qa('local-package', { messageId: message.id, selected, reviewed: true });
      return () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(pkg, null, 2)], { type: 'application/json' })); a.download = '审定条目.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); };
    }), busy),
    message.ticket && h('div', null, h('strong', null, '待人工审阅 · ' + message.model + ' · 自动替换可能遗漏'), pre(JSON.stringify(message.messages, null, 2)),
      h('label', null, h('input', { type: 'checkbox', checked: confirmed, disabled: busy, onChange: (e) => confirm(e.target.checked) }), '已审阅以上全部内容，同意本次发送'),
      button('按预览发送', submit, busy || !confirmed)),
    running && button('停止生成', () => qa('stop', { messageId: message.id }).catch((e) => report(e.message))),
    h('textarea', { value: answer, disabled: busy, style: { width: '100%', minHeight: 90 }, placeholder: '保留草稿，可在此补写', onChange: (e) => setAnswer(e.target.value) }),
    button('保存并核对引文', () => act(async () => { const r = await qa('save', { messageId: message.id, answer }); return () => show({ ...r.message, ticket: message.ticket }); }), busy),
    message.binding.quotes.map((q, i) => h('div', { key: i }, button('「' + q.quote + '」 · ' + (q.verified ? '字面一致' : '待核'), () => view(message.sources.find((s) => s.id === q.source)), busy || !q.source))));
}

function Panel({ api, caseId }) {
  const [library, setLibrary] = useState({ items: [], groups: [] }), [wikiIds, setWiki] = useState([]), [priority, setPriority] = useState([]);
  const [groupId, setGroup] = useState(''), [name, setName] = useState(''), [note, setNote] = useState('');
  const [data, setData] = useState({ items: [], documents: [], history: [] }), [ids, setIds] = useState([]), [files, setFiles] = useState([]);
  const [query, setQuery] = useState(''), [model, setModel] = useState(''), [message, setMessage] = useState(null);
  const [profile, setProfile] = useState({}), [filter, setFilter] = useState(''), [selected, setSelected] = useState([]);
  const [answer, setAnswer] = useState(''), [detail, setDetail] = useState(null), [scan, setScan] = useState(null);
  const [error, report] = useState(''), [busy, setBusy] = useState(false), [running, setRunning] = useState(false);
  const [confirmed, confirm] = useState(false), [hop, setHop] = useState(0);
  const epoch = useRef(0), flight = useRef(null);
  const qa = (action, body) => api('/qa', { caseId, action, ...body });
  const group = library.groups.find((g) => g.id === groupId);
  const show = (msg) => { confirm(false); setSelected([]); setMessage(msg); setAnswer(msg?.answer || ''); setDetail(null); };
  const act = (fn) => {
    const token = ++epoch.current;
    setBusy(true); report('');
    Promise.resolve().then(fn).then((done) => { if (epoch.current === token) done?.(); }, (e) => {
      if (epoch.current === token) { report(e.message); setDetail(null); if (/denied|unavailable|login/.test(e.message)) show(null); }
    }).finally(() => { if (epoch.current === token) setBusy(false); });
  };
  const refresh = () => act(async () => {
    const [nextData, libs] = await Promise.all([qa('list'), api('/groups', { action: 'list' })]);
    return () => { setData(nextData); setLibrary(libs); show(null); setIds([]); setScan(null); setWiki([]); setGroup(''); setPriority([]); };
  });
  useEffect(() => { refresh(); return () => { epoch.current++; if (flight.current) qa('stop', { messageId: flight.current }).catch((e) => console.warn(e.message)); }; }, []);
  const changeGroup = (action) => act(async () => {
    if (action === 'members') await api('/groups/members', { groupId, add: wikiIds, remove: group.members.filter((i) => !wikiIds.includes(i)) });
    else await api('/groups', { action, groupId, name, note });
    return refresh;
  });
  const next = (cursor) => act(async () => { const r = await qa('scan', cursor ? { cursor } : { documentIds: ids }); return () => setScan(r); });
  const ask = () => act(async () => { const r = await qa('preview', { documentIds: ids, query, model, groupId, wikiIds, priority, hop }); return () => show(r.message); });
  const submit = () => act(async () => {
    setRunning(true); flight.current = message.id; confirm(false);
    try { const r = await qa('start', { messageId: message.id, messages: message.messages, ticket: message.ticket, model: message.model, confirmed: true }); return () => show(r.message); }
    finally { flight.current = null; setRunning(false); }
  });
  const view = (s) => act(async () => { setDetail(null); const r = await api('/citations/detail', { caseId, messageId: message.id, citationId: s.id }); return () => setDetail(r); });
  return h('div', null,
    h(ScopeSelector, { busy, data, files, profile, setProfile, filter, setFilter, ids, setIds, scan, library, group, groupId, setGroup, wikiIds, setWiki, priority, setPriority, name, setName, note, setNote, refresh, act, qa, report, show, next, changeGroup, setFiles, setScan }),
    h('fieldset', { disabled: busy }, h('legend', null, '2 · 本地提问与审阅'),
      h('div', { style: rowStyle }, field(query, (q) => { setQuery(q); show(null); }, '输入问题'), field(model, (m) => { setModel(m); show(null); }, '模型 ID（留空仅本地）'),
        h('select', { value: hop, onChange: (e) => setHop(Number(e.target.value)) }, [0, 1, 2].map((n) => h('option', { key: n, value: n }, n ? n + ' 跳' : '纯关键词'))),
        button('检索并预览', ask, !query.trim() || !(ids.length || wikiIds.length || group))),
      h('details', null, h('summary', null, '历史回答 · ' + data.history.length), data.history.map((m) => h('div', { key: m.id }, button(new Date(m.updated).toLocaleString(), () => act(async () => { const r = await qa('get', { messageId: m.id }); return () => show(r.message); })))))),
    error && h('p', { role: 'alert' }, error),
    h(MessageView, { message, selected, setSelected, busy, confirmed, confirm, running, answer, setAnswer, view, act, qa, show, submit, report }),
    detail && h(Original, { detail, ask: (text) => { setQuery(text); show(null); } }));
}

function Original({ detail, ask }) {
  const s = detail.source;
  const p = s.positions?.[0];
  const pdf = detail.pdfBase64 && window.__ModuleLoader__.require('juscite/pdf-preview');
  return h('article', null, h('strong', null, s.title + ' @ ' + s.sourceRevision),
    h('p', null, p?.paragraph != null ? '原段落 ' + p.paragraph : p?.line != null ? '原行 ' + p.line : p?.precision === 'box' ? '原提取块位置' : s.kind === 'wiki' ? 'wiki 归纳与原件分列' : '仅能定位原页或原文，无可核对框'),
    !pdf && s.text && h('blockquote', null, '引文所在原文块 · ', s.text),
    pdf ? h(React.Suspense, { fallback: '加载原页…' }, h(pdf, { key: s.id, sourceId: s.sourceDocId, revision: s.sourceRevision, base64Content: detail.pdfBase64, fileName: s.title, initialPage: s.page, rects: p?.rects, onAskAI: (sel) => ask(sel.text) }))
      : h('pre', { style: { maxHeight: 320, overflow: 'auto', whiteSpace: 'pre-wrap' } }, (() => {
        const text = detail.content || '';
        const start = text.indexOf(s.text);
        if (start < 0 || start !== text.lastIndexOf(s.text)) return text;
        return [text.slice(0, start), h('mark', { key: 'match', ref: (el) => el?.scrollIntoView({ block: 'nearest' }) }, s.text), text.slice(start + s.text.length)];
      })()),
    detail.originals?.map((o) => h('div', { key: o.filename }, o.filename, o.not_found ? ' · 原件缺失' : o.binary ? ' · 二进制，请从知识库原件入口查阅' : pre(o.content))));
}
