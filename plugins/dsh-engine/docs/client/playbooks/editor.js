// P04-W11：PlaybookEditor、autosave hook 与 RulebookDraftPanel。
import React from 'react'
import {
  Field, PlaybookRuleForm, PLAYBOOK_FORMATS, RULE_FORM_TABS,
  createPlaybookRule, movePlaybookRule, playbooksApi, jbBtn, jbCard, jbField, jbHelp, jbInput, jbLabel,
} from './rule-form.js'

const { createElement: h, useCallback, useEffect, useRef, useState } = React
const jbPane = { display: 'grid', gridTemplateColumns: 'minmax(220px, 300px) minmax(0, 1fr)', gap: 16, alignItems: 'start' }
const ruleDisplayName = (rule) => rule.name.trim() || '未命名规则'

export function useUndoNotice() {
  const [notice, setNotice] = useState(null), timer = useRef(null)
  const show = useCallback((message, undo) => {
    if (timer.current) clearTimeout(timer.current)
    setNotice({ message, undo })
    timer.current = setTimeout(() => setNotice(null), 8000)
  }, [])
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
  const dismiss = () => { if (timer.current) clearTimeout(timer.current); setNotice(null) }
  return { notice, show, dismiss }
}

export function usePlaybookAutosave(onSaved) {
  const [status, setStatus] = useState('idle')
  const pending = useRef(new Map()), running = useRef(null), timer = useRef(null), savedCallback = useRef(onSaved)
  useEffect(() => { savedCallback.current = onSaved }, [onSaved])
  useEffect(() => { if (status !== 'saved') return; const t = setTimeout(() => setStatus('idle'), 2000); return () => clearTimeout(t) }, [status])
  const flush = useCallback(function flush() {
    if (timer.current) clearTimeout(timer.current)
    if (running.current) return running.current
    if (!pending.current.size) return Promise.resolve(true)
    setStatus('saving')
    running.current = (async () => {
      try {
        while (pending.current.size) {
          const change = pending.current.values().next().value
          const saved = await playbooksApi('playbooks/save', { id: change.id, content: change.content, expectedRevision: change.expectedRevision })
          if (pending.current.get(change.id) === change) { pending.current.delete(change.id); savedCallback.current(saved) }
        }
        setStatus('saved'); return true
      } catch { setStatus('error'); return false }
      finally { running.current = null }
    })()
    return running.current
  }, [])
  const schedule = useCallback((change) => { pending.current.set(change.id, change); setStatus('saving'); if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => { void flush() }, 800) }, [flush])
  const cancel = useCallback((id) => { if (!pending.current.delete(id) || pending.current.size) return; if (timer.current) clearTimeout(timer.current); timer.current = null; if (!running.current) setStatus('idle') }, [])
  return { status, schedule, flush, cancel, resetStatus: () => setStatus('idle') }
}

function usePlaybookMutations(content, onChange, selectedRule, onSelectRule, disabled, setExpandedTopics) {
  const ungrouped = content?.rules ?? [], topics = content?.topics ?? [], rules = [...ungrouped, ...topics.flatMap((t) => t?.rules ?? [])]
  const expand = (id) => setExpandedTopics((cur) => new Set([...cur, id]))
  const addRule = (topicId) => {
    if (disabled) return
    const rule = createPlaybookRule(rules.length + 1)
    onChange({ ...content, rules: topicId ? ungrouped : [...ungrouped, rule], topics: topicId ? topics.map((t) => (t.id === topicId ? { ...t, rules: [...(t.rules ?? []), rule] } : t)) : topics })
    if (topicId) expand(topicId)
    onSelectRule(rule.id)
  }
  const addTopic = () => { if (disabled) return; const id = `topic-${crypto.randomUUID()}`; onChange({ ...content, topics: [...topics, { id, name: '新主题', rules: [] }] }); expand(id) }
  const moveRule = (ruleId, target) => {
    if (disabled) return
    const next = movePlaybookRule(content, ruleId, target)
    if (next === content) return
    onChange(next); onSelectRule(ruleId); if (target.topicId) expand(target.topicId)
  }
  const deleteRule = (ruleId) => {
    if (disabled) return
    const rem = ungrouped.filter((r) => r.id !== ruleId), nextTopics = topics.map((t) => ({ ...t, rules: (t.rules ?? []).filter((r) => r.id !== ruleId) }))
    onChange({ ...content, rules: rem, topics: nextTopics })
    if (selectedRule?.id === ruleId) onSelectRule(rem[0]?.id ?? nextTopics.find((t) => t.rules.length > 0)?.rules[0]?.id ?? null)
  }
  const duplicateRule = (ruleId) => {
    if (disabled) return
    const src = rules.find((r) => r.id === ruleId); if (!src) return
    const copy = { ...JSON.parse(JSON.stringify(src)), id: `rule-${crypto.randomUUID()}`, name: `${ruleDisplayName(src)}（副本）` }
    const ins = (list) => (list ?? []).flatMap((r) => (r.id === ruleId ? [r, copy] : [r]))
    onChange({ ...content, rules: ins(ungrouped), topics: topics.map((t) => ({ ...t, rules: ins(t?.rules) })) })
    const topic = topics.find((e) => (e?.rules ?? []).some((r) => r.id === ruleId)); if (topic) expand(topic.id)
    onSelectRule(copy.id)
  }
  const removeTopic = (topicId) => {
    if (disabled) return
    const topic = topics.find((e) => e.id === topicId); if (!topic) return
    onChange({ ...content, rules: [...ungrouped, ...(topic.rules ?? [])], topics: topics.filter((e) => e.id !== topicId) })
  }
  const replaceRule = (next) => onChange({ ...content, rules: ungrouped.map((r) => (r.id === next.id ? next : r)), topics: topics.map((t) => ({ ...t, rules: (t.rules ?? []).map((r) => (r.id === next.id ? next : r)) })) })
  return { ungrouped, rules, addRule, addTopic, moveRule, deleteRule, duplicateRule, removeTopic, replaceRule }
}

function PlaybookSidebar({ content, ungrouped, rules, selectedRule, expandedTopics, setExpandedTopics, disabled, onSelectRule, onChange, muts }) {
  const topics = content?.topics ?? []
  const ruleButton = (rule, topicId = null) => h('div', { key: rule.id, style: { display: 'flex', alignItems: 'center', gap: 4 } },
    h('button', {
      type: 'button', 'aria-pressed': selectedRule?.id === rule.id, title: ruleDisplayName(rule), disabled, draggable: !disabled,
      style: { ...jbBtn, flex: 1, minWidth: 0, textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', background: selectedRule?.id === rule.id ? 'var(--ds-surface-subtle, #e8eaed)' : undefined, paddingLeft: topicId ? 20 : 8 },
      onClick: () => onSelectRule(rule.id),
      onDragStart: (e) => { e.dataTransfer.setData('application/x-juscite-playbook-rule', rule.id); e.dataTransfer.effectAllowed = 'move' },
    }, ruleDisplayName(rule)),
    h('span', { style: { display: 'flex', gap: 2 } },
      h('button', { style: { ...jbBtn, padding: '2px 5px' }, title: '复制规则', disabled, onClick: () => muts.duplicateRule(rule.id) }, '⧉'),
      topicId && h('button', { style: { ...jbBtn, padding: '2px 5px' }, title: '移出主题', disabled, onClick: () => muts.moveRule(rule.id, { topicId: null }) }, '⤴'),
      h('button', { style: { ...jbBtn, padding: '2px 5px' }, title: '删除规则', disabled, onClick: () => muts.deleteRule(rule.id) }, '🗑')))
  return h('section', {
    'aria-label': '主题与规则', style: { border: '1px solid var(--ds-border,#dadce0)', borderRadius: 8, padding: 10, maxHeight: 520, overflow: 'auto' },
    onDragOver: (e) => { if (e.dataTransfer.types.includes('application/x-juscite-playbook-rule')) e.preventDefault() },
    onDrop: (e) => { const id = e.dataTransfer.getData('application/x-juscite-playbook-rule'); if (id) muts.moveRule(id, { topicId: null }) },
  },
  h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 } },
    h('h2', { style: { fontSize: 13, margin: 0 } }, '规则'),
    h('span', { style: { display: 'flex', gap: 4 } }, h('button', { style: jbBtn, disabled, onClick: () => muts.addRule() }, '+ 规则'), h('button', { style: jbBtn, disabled, onClick: muts.addTopic }, '+ 主题'))),
  rules.length === 0 && topics.length === 0 && h('p', { style: jbHelp }, '添加一条规则开始。'),
  ungrouped.map((rule) => ruleButton(rule)),
  topics.map((topic) => h('div', { key: topic.id, style: { marginTop: 6 } },
    h('div', { style: { display: 'flex', alignItems: 'center', gap: 4 } },
      h('button', { style: { ...jbBtn, padding: '2px 6px' }, 'aria-expanded': expandedTopics.has(topic.id), onClick: () => setExpandedTopics((cur) => { const n = new Set(cur); if (n.has(topic.id)) n.delete(topic.id); else n.add(topic.id); return n }) }, expandedTopics.has(topic.id) ? '▾' : '▸'),
      h('input', { value: topic.name, 'aria-label': '主题名称', disabled, style: { ...jbInput, fontWeight: 600 }, onChange: (e) => onChange({ ...content, topics: topics.map((item) => (item.id === topic.id ? { ...item, name: e.target.value } : item)) }) }),
      h('button', { style: { ...jbBtn, padding: '2px 5px' }, title: '添加规则到主题', disabled, onClick: () => muts.addRule(topic.id) }, '+'),
      h('button', { style: { ...jbBtn, padding: '2px 5px' }, title: '删除主题（保留规则）', disabled, onClick: () => muts.removeTopic(topic.id) }, '🗑')),
    expandedTopics.has(topic.id) && h('div', { style: { marginTop: 4 } }, (topic.rules ?? []).map((rule) => ruleButton(rule, topic.id))))))
}

export function PlaybookEditor({ content, onChange, selectedRuleId, onSelectRule, disabled }) {
  const topics = content?.topics ?? []
  const [expandedTopics, setExpandedTopics] = useState(() => new Set(topics.map((t) => t.id))), [ruleTab, setRuleTab] = useState('details')
  const ungrouped = content?.rules ?? [], rules = [...ungrouped, ...topics.flatMap((t) => t?.rules ?? [])]
  const selectedRule = rules.find((r) => r.id === selectedRuleId) ?? rules[0]
  const { notice, show, dismiss } = useUndoNotice()
  const muts = usePlaybookMutations(content, onChange, selectedRule, onSelectRule, disabled, setExpandedTopics)
  const latest = useRef({ content, onChange, onSelectRule, disabled })
  useEffect(() => { latest.current = { content, onChange, onSelectRule, disabled } })
  const updateRule = (ruleId, recipe) => {
    const cur = latest.current; if (cur.disabled) return
    let found = false
    const apply = (list) => (list ?? []).map((r) => { if (r.id !== ruleId) return r; found = true; return recipe(r) })
    const next = { ...cur.content, rules: apply(cur.content?.rules), topics: (cur.content?.topics ?? []).map((t) => ({ ...t, rules: apply(t?.rules) })) }
    if (!found) return
    cur.onChange(next); cur.onSelectRule(ruleId)
  }
  const replaceRuleWithUndo = (next, message, undo) => { muts.replaceRule(next); show(message, () => { updateRule(next.id, undo); setRuleTab('positions') }) }
  return h('div', null,
    notice && h('div', { role: 'status', style: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, padding: '6px 10px', marginBottom: 8, background: 'var(--ds-surface-subtle, #e8eaed)', borderLeft: '3px solid var(--ds-accent, #1a73e8)', borderRadius: 4 } },
      h('span', null, notice.message), h('button', { style: jbBtn, onClick: () => { notice.undo(); dismiss() } }, '撤销'), h('button', { style: jbBtn, onClick: dismiss }, '知道了')),
    h('div', { style: jbPane },
      h(PlaybookSidebar, { content, ungrouped, rules, selectedRule, expandedTopics, setExpandedTopics, disabled, onSelectRule, onChange, muts }),
      h('section', { 'aria-label': '规则编辑器', style: { border: '1px solid var(--ds-border,#dadce0)', borderRadius: 8, padding: 12, maxHeight: 520, overflow: 'auto' } },
        selectedRule ? h('fieldset', { disabled, style: { border: 0, padding: 0, margin: 0 } },
          h('div', { style: { minWidth: 0, flex: 1 } }, h('label', { style: jbLabel }, '规则'),
            h('textarea', { rows: 1, value: selectedRule.name, placeholder: '未命名规则', style: { ...jbInput, fontSize: 17, resize: 'none' }, onChange: (e) => muts.replaceRule({ ...selectedRule, name: e.target.value.replace(/\s*\n\s*/g, ' ') }), onKeyDown: (e) => { if (e.key === 'Enter') e.preventDefault() } })),
          h('div', { role: 'group', 'aria-label': '规则分区', style: { display: 'flex', flexWrap: 'wrap', gap: 6, margin: '10px 0' } },
            RULE_FORM_TABS.map((t) => h('button', { key: t.id, style: { ...jbBtn, fontWeight: ruleTab === t.id ? 700 : 400, background: ruleTab === t.id ? 'var(--ds-surface-subtle, #e8eaed)' : undefined }, onClick: () => setRuleTab(t.id) }, t.label))),
          h(PlaybookRuleForm, { key: selectedRule.id, tab: ruleTab, rule: selectedRule, disabled, onChange: muts.replaceRule, onUndoableChange: replaceRuleWithUndo }))
          : h('p', { style: jbHelp }, disabled ? '这个规则库还没有规则。' : '添加一条规则开始构建规则库。'))))
}

function RulebookDraftItems({ draft, setDraft, patchFaq }) {
  return h('div', { style: { marginTop: 10 } },
    h('p', { style: jbHelp }, `草稿 ${draft.draftId} · source=${draft.source} · 条目 ${draft.faqs.length}`, draft.sample_range && draft.sample_range.total > 0 ? ` · 样本读取 0-${draft.sample_range.used} / ${draft.sample_range.total} 字符（超出部分未读取）` : ' · 无样本'),
    h(Field, { label: '规则簿标题', value: draft.title, onChange: (title) => setDraft((cur) => ({ ...cur, title })) }),
    draft.faqs.map((faq, index) => h('fieldset', { key: faq.id, style: { ...jbCard, marginBottom: 8 } },
      h('legend', null, `条目 ${index + 1}${faq.formatWasUnknown ? '（未知格式已回退为文本，可编辑）' : ''}`),
      h('div', { style: { display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' } },
        h(Field, { label: '问题', value: faq.question, onChange: (question) => patchFaq(index, { question }) }),
        h(Field, { label: '列名（中文不截断）', value: faq.column_name, onChange: (column_name) => patchFaq(index, { column_name }) }),
        h('div', { style: jbField }, h('label', { style: jbLabel }, '格式'), h('select', { value: faq.format, style: jbInput, onChange: (e) => patchFaq(index, { format: e.target.value }) }, PLAYBOOK_FORMATS.map((f) => h('option', { value: f, key: f }, f)))),
        h('div', { style: jbField }, h('label', { style: jbLabel }, '严重度'), h('select', { value: faq.severity, style: jbInput, onChange: (e) => patchFaq(index, { severity: e.target.value }) }, ['info', 'warning', 'error'].map((s) => h('option', { value: s, key: s }, s)))),
        h(Field, { label: '类别', value: faq.category, onChange: (category) => patchFaq(index, { category }) }),
        h(Field, { label: 'tags（逗号分隔）', value: (faq.tags || []).join(', '), onChange: (v) => patchFaq(index, { tags: v.split(',').map((t) => t.trim()).filter(Boolean) }) })),
      h(Field, { label: 'prompt', value: faq.prompt, onChange: (prompt) => patchFaq(index, { prompt }), multiline: true }),
      h(Field, { label: 'rationale', value: faq.rationale, onChange: (rationale) => patchFaq(index, { rationale }), multiline: true }))))
}

export function RulebookDraftPanel({ documents, onSaved }) {
  const [form, setForm] = useState({ documentType: '合同', sampleDocumentId: '', revision: '', count: 8, extraRequirements: '' })
  const [draft, setDraft] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const generate = async () => {
    setBusy(true); setError(''); setNotice('')
    try {
      const result = await playbooksApi('rulebooks/generate', { documentType: form.documentType, ...(form.sampleDocumentId ? { sampleDocumentId: form.sampleDocumentId, revision: form.revision === '' ? undefined : Number(form.revision) } : {}), count: Number(form.count) || 8, extraRequirements: form.extraRequirements })
      setDraft(result); setNotice(result.notice || '')
    } catch (f) { setError(f.message) } finally { setBusy(false) }
  }
  const patchFaq = (index, patch) => setDraft((cur) => ({ ...cur, faqs: cur.faqs.map((faq, i) => (i === index ? { ...faq, ...patch } : faq)) }))
  const confirm = async () => {
    setBusy(true); setError('')
    try {
      const result = await playbooksApi('rulebooks/confirm', { draftId: draft.draftId, title: draft.title, faqs: draft.faqs })
      setNotice(`已保存为规则库「${result.playbook.name}」（id=${result.playbook.id}），列可被 run_playbook 消费。`)
      setDraft(null); onSaved?.(result.playbook)
    } catch (f) { setError(f.message) } finally { setBusy(false) }
  }
  return h('section', { 'aria-label': '规则簿生成', style: jbCard },
    h('h3', { style: { fontSize: 14, margin: '0 0 8px' } }, '规则簿生成（无指南时从样例文档起草）'),
    h('div', { style: { display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' } },
      h(Field, { label: '文书类型', value: form.documentType, onChange: (documentType) => setForm({ ...form, documentType }) }),
      h('div', { style: jbField }, h('label', { style: jbLabel }, '样本文书（可选）'),
        h('select', { value: form.sampleDocumentId, style: jbInput, onChange: (e) => setForm({ ...form, sampleDocumentId: e.target.value }) }, h('option', { value: '' }, '不使用样本'), documents.map((item) => h('option', { value: item.id, key: item.id }, item.title + (item.revision ? ` · V${item.revision}` : ''))))),
      h(Field, { label: '样本版本（可选）', value: form.revision, onChange: (revision) => setForm({ ...form, revision }) }),
      h(Field, { label: '条目数（1–50）', value: String(form.count), onChange: (count) => setForm({ ...form, count }) }),
      h(Field, { label: '附加要求（可选）', value: form.extraRequirements, onChange: (extraRequirements) => setForm({ ...form, extraRequirements }) })),
    h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
      h('button', { style: jbBtn, disabled: busy, onClick: generate }, busy ? '生成中…' : '生成草稿'),
      draft && h('button', { style: jbBtn, disabled: busy, onClick: confirm }, '确认保存为规则库'),
      draft && h('button', { style: jbBtn, disabled: busy, onClick: () => setDraft(null) }, '丢弃草稿')),
    error && h('p', { className: 'jd-error', role: 'alert', style: { marginTop: 8 } }, error),
    notice && h('p', { className: 'jd-notice', role: 'status', style: { marginTop: 8 } }, notice),
    draft && h(RulebookDraftItems, { draft, setDraft, patchFaq }))
}
