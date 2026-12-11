  // P04-W11：Playbook 客户端模块（PlaybookPage / PlaybookEditor / PlaybookRuleForm /
  // RulebookDraftPanel 与纯移动/默认规则函数）：React 用宿主 h()（同 docs-client.js
  // 样式），API 走 /v1/dsh/plugin-api/api/juscite-docs/playbooks/* 与 /rulebooks/*；
  // 3 编辑 tab（概览/立场/升级）、标准/回退/不可接受与样例 usage 冲突提示、源段定位、
  // 只读浏览、基于最新状态局部 Undo；autosave 串行尾写+expectedRevision。跨人分享
  // 未配远端协作时如实标「仅本机可用」。中文文案直写。来源登记见
  // plugins/dsh-engine/PROVENANCE.md「docs 包 P04-W11」节。
  const { useEffect, useRef, useState, useCallback } = require('react')

  const API = '/v1/dsh/plugin-api/api/juscite-docs/'
  async function playbooksApi(action, body) {
    const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(API + action, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
    const value = JSON.parse(response.body)
    if (!response.ok || value.ok === false) throw new Error(value.error || value.message || '规则库操作未完成')
    return value
  }

  // —— playbookRuleMoves.ts 原样（仅去类型）：纯移动保规则 ID/内容 ——
  function movePlaybookRule(content, ruleId, target) {
    const rootRules = content.rules ?? []
    const rule = [...rootRules, ...content.topics.flatMap(topic => topic.rules)].find(entry => entry.id === ruleId)
    const destination = target.topicId === null
      ? rootRules
      : content.topics.find(topic => topic.id === target.topicId)?.rules
    if (!rule || !destination || target.ruleId === ruleId) return content
    if (target.ruleId && !destination.some(entry => entry.id === target.ruleId)) return content
    const next = destination.filter(entry => entry.id !== ruleId)
    const index = target.ruleId
      ? next.findIndex(entry => entry.id === target.ruleId) + (target.position === 'after' ? 1 : 0)
      : next.length
    next.splice(index, 0, rule)
    if (next.length === destination.length && next.every((entry, i) => entry === destination[i])) return content
    return {
      ...content,
      rules: target.topicId === null ? next : rootRules.filter(entry => entry.id !== ruleId),
      topics: content.topics.map(topic => ({
        ...topic,
        rules: topic.id === target.topicId ? next : topic.rules.filter(entry => entry.id !== ruleId),
      })),
    }
  }

  // —— playbookRules.ts 原样（仅去类型）：默认规则函数 ——
  function createPlaybookRule(index) {
    return {
      id: `rule-${crypto.randomUUID()}`,
      name: `新规则 ${index}`,
      // 内容 schema 在首次编辑前也要求 concept。
      concept: '描述这条规则要找的合同条款。',
      scope: 'clause',
      required: false,
      guidance: '',
      standard: null,
      fallbacks: [],
      unacceptable: [],
      conditions: [],
      actions: [],
      sourceRefs: [],
    }
  }

  // —— PlaybookRuleForm.tsx 编译适配 ——
  const POSITION_GROUPS = {
    standard: { dot: '#10b981', title: '标准立场', label: '标准', empty: '暂无。', usage: 'preferred' },
    fallbacks: { dot: '#f59e0b', title: '回退立场', label: '回退', empty: '暂无。', usage: 'illustrative' },
    unacceptable: { dot: '#ef4444', title: '不可接受立场', label: '不可接受', empty: '暂无。', usage: 'unacceptable' },
  }
  const USAGE_OPTIONS = [
    { value: 'illustrative', label: '示例' },
    { value: 'preferred', label: '优先' },
    { value: 'verbatim', label: '逐字' },
    { value: 'accepted', label: '既往接受' },
    { value: 'unacceptable', label: '不可接受' },
  ]
  const RULE_FORM_TABS = [
    { id: 'details', label: '概览' },
    { id: 'positions', label: '立场' },
    { id: 'escalation', label: '升级' },
  ]

  /** 样例条款的 usage 与其所属立场冲突时给具名提示（原 clauseUsageConflict）。 */
  function clauseUsageConflict(kind, usage) {
    if (kind === 'unacceptable')
      return usage === 'illustrative' || usage === 'unacceptable' ? null : '与该「不可接受」立场冲突。'
    return usage === 'unacceptable' ? '与该「可接受」立场冲突。' : null
  }

  /** 源标记 P4 / T2R3C1 的人话描述（原 describeSourceRefs，中文文案）。 */
  function describeSourceRefs(refs) {
    return refs
      .map(ref => {
        const paragraph = /^P(\d+)$/.exec(ref)
        if (paragraph) return `段落 ${paragraph[1]}`
        const cell = /^T(\d+)R(\d+)C(\d+)$/.exec(ref)
        if (cell) return `表格 ${cell[1]}，行 ${cell[2]}，单元格 ${cell[3]}`
        return ref
      })
      .join('；')
  }

  /** 源段定位跳转：发宿主事件（编辑器侧监听可滚动到对应段落/单元格）。 */
  function locateSourceRef(ref) {
    window.dispatchEvent(new CustomEvent('juscite-docs-locate-source', { detail: { sourceRef: ref } }))
  }

  const jbField = { marginBottom: 12 }
  const jbLabel = { display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ds-text-muted, #5f6368)', marginBottom: 4 }
  const jbInput = { width: '100%', font: 'inherit', fontSize: 13, padding: '6px 8px', border: '1px solid var(--ds-border, #dadce0)', borderRadius: 4, background: 'var(--ds-surface-card, #fff)', color: 'var(--ds-text, #202124)', boxSizing: 'border-box' }
  const jbHelp = { fontSize: 12, color: 'var(--ds-text-muted, #5f6368)', marginTop: 4, lineHeight: 1.5 }
  const jbBtn = { font: 'inherit', fontSize: 12, padding: '5px 10px', border: '1px solid var(--ds-border, #dadce0)', borderRadius: 5, background: 'var(--ds-surface-card, #fff)', color: 'var(--ds-text, #202124)', cursor: 'pointer' }
  const jbCard = { border: '1px solid var(--ds-border, #dadce0)', borderRadius: 8, padding: 12, marginBottom: 12 }

  function Field({ label, help, value, onChange, multiline, rows = 2 }) {
    const id = useRef(`jb-f-${Math.random().toString(36).slice(2)}`).current
    return h('div', { style: jbField },
      h('label', { htmlFor: id, style: jbLabel }, label),
      multiline
        ? h('textarea', { id, value, rows, style: { ...jbInput, resize: 'vertical' }, onChange: event => onChange(event.target.value) })
        : h('input', { id, value, style: jbInput, onChange: event => onChange(event.target.value) }),
      help ? h('p', { style: jbHelp }, help) : null)
  }

  function SelectField({ label, help, value, options, onChange }) {
    const id = useRef(`jb-s-${Math.random().toString(36).slice(2)}`).current
    return h('div', { style: jbField },
      h('label', { htmlFor: id, style: jbLabel }, label),
      h('select', { id, value, style: jbInput, onChange: event => onChange(event.target.value) },
        options.map(option => h('option', { value: option.value, key: option.value }, option.label))),
      help ? h('p', { style: jbHelp }, help) : null)
  }

  function parseLines(textValue) {
    return textValue.split('\n').map(line => line.trim()).filter(Boolean)
  }

  /** 条件保存为逐条句子；保留输入文本让空行活到下一条输入（原 ConditionsField）。 */
  function ConditionsField({ value, onChange }) {
    const [textValue, setTextValue] = useState(() => value.join('\n'))
    const [synced, setSynced] = useState(value)
    if (synced !== value) {
      setSynced(value)
      if (parseLines(textValue).join('\n') !== value.join('\n')) setTextValue(value.join('\n'))
    }
    return h('div', { style: jbField },
      h('label', { style: jbLabel }, '仅当满足以下条件时适用'),
      h('textarea', { value: textValue, rows: 2, style: { ...jbInput, resize: 'vertical', minHeight: 52 },
        onChange: event => {
          setTextValue(event.target.value)
          const next = parseLines(event.target.value)
          if (next.join('\n') !== value.join('\n')) onChange(next)
        } }),
      h('p', { style: jbHelp }, '每行一个条件。规则总是适用时留空。'))
  }

  const savedActions = rows => rows.filter(row => row.instruction.trim())
  const sameActions = (a, b) => a.length === b.length && a.every((row, index) => row.scenario === b[index].scenario && row.instruction === b[index].instruction)

  /** 升级行要有指令才保存；未写完的行留在本地（原 EscalationField）。 */
  function EscalationField({ value, onChange, disabled }) {
    const [rows, setRows] = useState(value)
    const [synced, setSynced] = useState(value)
    if (synced !== value) {
      setSynced(value)
      if (!sameActions(savedActions(rows), value)) setRows(value)
    }
    const commit = next => {
      setRows(next)
      const saved = savedActions(next)
      if (!sameActions(saved, value)) onChange(saved)
    }
    const addEscalation = () => commit([...rows, { scenario: '', instruction: '' }])
    if (rows.length === 0)
      return h('div', { style: { ...jbCard, textAlign: 'center' } },
        h('p', { style: jbHelp }, '描述审查可能遇到的情况及届时做法。「那么」填完才会保存。'),
        h('button', { style: jbBtn, disabled, onClick: addEscalation }, '+ 添加升级动作'))
    return h('div', null, rows.map((row, index) => h('fieldset', { key: index, style: jbCard },
      h('legend', null, `升级 ${index + 1}`),
      h('div', { style: { display: 'flex', gap: 6, justifyContent: 'flex-end', marginBottom: 6 } },
        h('button', { style: jbBtn, disabled, onClick: () => commit([...rows.slice(0, index + 1), { ...row }, ...rows.slice(index + 1)]) }, '复制'),
        h('button', { style: jbBtn, disabled, onClick: () => commit(rows.filter((_, i) => i !== index)) }, '删除')),
      h(Field, { label: '当', value: row.scenario, onChange: scenario => commit(rows.map((r, i) => (i === index ? { ...r, scenario } : r))) }),
      h(Field, { label: '那么', value: row.instruction, onChange: instruction => commit(rows.map((r, i) => (i === index ? { ...r, instruction } : r))), multiline: true }))),
      h('button', { style: jbBtn, disabled, onClick: addEscalation }, '+ 添加升级动作'))
  }

  const positionsOf = (rule, kind) => (kind === 'standard' ? (rule.standard ? [rule.standard] : []) : rule[kind])
  const withPositions = (rule, kind, positions) => (kind === 'standard' ? { ...rule, standard: positions[0] ?? null } : { ...rule, [kind]: positions })
  const insertAt = (items, index, item) => {
    const next = [...items]
    next.splice(Math.min(index, next.length), 0, item)
    return next
  }
  const positionLabel = (kind, index) => (kind === 'standard' ? POSITION_GROUPS[kind].label : `${POSITION_GROUPS[kind].label} ${index + 1}`)

  function PositionGroup({ kind, rule, onChange, onUndoableChange, disabled }) {
    const group = POSITION_GROUPS[kind]
    const positions = positionsOf(rule, kind)
    const canAdd = kind !== 'standard' || positions.length === 0
    const setPositions = next => onChange(withPositions(rule, kind, next))
    const removePosition = index => {
      const removed = positions[index]
      const next = withPositions(rule, kind, positions.filter((_, i) => i !== index))
      if (!removed.criteria.trim() && removed.sampleClauses.length === 0) { onChange(next); return }
      onUndoableChange(next, `已删除${positionLabel(kind, index)}。`, latest => {
        const current = positionsOf(latest, kind)
        if (kind === 'standard' && current.length) return latest
        return withPositions(latest, kind, insertAt(current, index, removed))
      })
    }
    const movePosition = (index, offset) => {
      const next = [...positions]
      ;[next[index], next[index + offset]] = [next[index + offset], next[index]]
      setPositions(next)
    }
    const removeClause = (positionIndex, clauseIndex) => {
      const position = positions[positionIndex]
      const removed = position.sampleClauses[clauseIndex]
      const next = withPositions(rule, kind, positions.map((entry, i) => i === positionIndex
        ? { ...entry, sampleClauses: entry.sampleClauses.filter((_, j) => j !== clauseIndex) }
        : entry))
      if (!removed.text.trim()) { onChange(next); return }
      onUndoableChange(next, `已从${positionLabel(kind, positionIndex)}删除条款 ${clauseIndex + 1}。`, latest => {
        const current = positionsOf(latest, kind)
        if (!current[positionIndex]) return latest
        return withPositions(latest, kind, current.map((entry, i) => i === positionIndex
          ? { ...entry, sampleClauses: insertAt(entry.sampleClauses, clauseIndex, removed) }
          : entry))
      })
    }
    return h('section', { style: { ...jbCard, background: 'rgba(127,127,127,0.06)' } },
      h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 } },
        h('h4', { style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, margin: '0 0 6px' } },
          h('span', { style: { width: 8, height: 8, borderRadius: '50%', background: group.dot, display: 'inline-block' } }),
          group.title),
        canAdd && h('button', { style: jbBtn, disabled, onClick: () => setPositions([...positions, { name: group.label, criteria: '', sampleClauses: [] }]) }, '+ 添加')),
      positions.length === 0
        ? h('p', { style: jbHelp }, group.empty)
        : positions.map((position, index) => h('div', { key: index, style: { ...jbCard, marginBottom: 8 } },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 6 } },
              kind !== 'standard' && h('span', { style: { fontSize: 12, color: 'var(--ds-text-muted,#5f6368)' } }, `${index + 1}.`),
              h('input', { 'aria-label': `${positionLabel(kind, index)}名称`, value: position.name, placeholder: positionLabel(kind, index),
                style: { ...jbInput, fontWeight: 600 },
                onChange: event => onChange(withPositions(rule, kind, positions.map((p, i) => (i === index ? { ...position, name: event.target.value } : p)))) }),
              h('button', { style: jbBtn, disabled: disabled || index === 0, onClick: () => movePosition(index, -1) }, '↑'),
              h('button', { style: jbBtn, disabled: disabled || index === positions.length - 1, onClick: () => movePosition(index, 1) }, '↓'),
              h('button', { style: jbBtn, disabled, onClick: () => removePosition(index) }, '删除')),
            h(Field, { label: '判定标准', value: position.criteria, onChange: criteria => setPositions(positions.map((p, i) => (i === index ? { ...position, criteria } : p))), multiline: true }),
            h('div', null,
              h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } },
                h('span', { style: jbLabel }, '样例条款'),
                h('button', { style: jbBtn, disabled, onClick: () => onChange(withPositions(rule, kind, positions.map((p, i) => (i === index
                  ? { ...position, sampleClauses: [...position.sampleClauses, { text: '', usage: group.usage, sourceRefs: [] }] }
                  : p)))) }, '+ 添加条款')),
              position.sampleClauses.map((clause, clauseIndex) => {
                const conflict = clauseUsageConflict(kind, clause.usage)
                return h('div', { key: clauseIndex, style: { border: '1px solid var(--ds-border,#dadce0)', borderRadius: 6, padding: 8, marginTop: 6 } },
                  h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 } },
                    h('span', { style: { fontSize: 12, color: 'var(--ds-text-muted,#5f6368)' } }, `条款 ${clauseIndex + 1}`),
                    h('select', { 'aria-label': `条款 ${clauseIndex + 1} 用法`, value: clause.usage, style: { ...jbInput, width: 'auto' },
                      onChange: event => onChange(withPositions(rule, kind, positions.map((p, i) => (i === index
                        ? { ...position, sampleClauses: position.sampleClauses.map((entry, j) => (j === clauseIndex ? { ...clause, usage: event.target.value } : entry)) }
                        : p)))) },
                      USAGE_OPTIONS.map(option => h('option', { value: option.value, key: option.value }, option.label))),
                    h('button', { style: jbBtn, 'aria-label': `删除条款 ${clauseIndex + 1}`, disabled, onClick: () => removeClause(index, clauseIndex) }, '×')),
                  h('textarea', { value: clause.text, rows: 3, style: { ...jbInput, resize: 'vertical' },
                    onChange: event => onChange(withPositions(rule, kind, positions.map((p, i) => (i === index
                      ? { ...position, sampleClauses: position.sampleClauses.map((entry, j) => (j === clauseIndex ? { ...clause, text: event.target.value } : entry)) }
                      : p)))) }),
                  conflict && h('p', { style: { fontSize: 12, color: '#92400e', margin: '4px 0 0' } }, conflict))
              })))))
  }

  function PlaybookRuleForm({ tab, rule, onChange, onUndoableChange, disabled }) {
    if (tab === 'positions')
      return h('div', null, ['standard', 'fallbacks', 'unacceptable'].map(kind =>
        h(PositionGroup, { key: kind, kind, rule, onChange, onUndoableChange, disabled })))
    if (tab === 'escalation')
      return h(EscalationField, { value: rule.actions, onChange: actions => onChange({ ...rule, actions }), disabled })
    return h('div', null,
      rule.sourceRefs.length > 0 && h('p', { style: { ...jbHelp, marginBottom: 8, overflowWrap: 'anywhere' } },
        '来源：', describeSourceRefs(rule.sourceRefs),
        h('button', { style: { ...jbBtn, marginLeft: 8 }, onClick: () => locateSourceRef(rule.sourceRefs[0]) }, '定位')),
      h('div', { style: { display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' } },
        h(SelectField, { label: '作用范围', value: rule.scope, onChange: scope => onChange({ ...rule, scope }),
          options: [{ value: 'clause', label: '条款' }, { value: 'agreement', label: '整份协议' }],
          help: '选择这条规则适用于单个条款还是整份协议。' }),
        h(SelectField, { label: '要求', value: rule.required ? 'required' : 'optional', onChange: value => onChange({ ...rule, required: value === 'required' }),
          options: [{ value: 'optional', label: '可选' }, { value: 'required', label: '必备' }],
          help: rule.required ? '合同缺少该条款时，审查会标记缺失并建议补入条款。' : '合同缺少该条款时，审查不作标记。' })),
      h(Field, { label: '要识别的概念', help: '描述条款，便于审查在任何合同中找到它。', value: rule.concept, onChange: concept => onChange({ ...rule, concept }), multiline: true }),
      h(ConditionsField, { value: rule.conditions, onChange: conditions => onChange({ ...rule, conditions }) }),
      h(Field, { label: '补充指引', help: '审查在这条规则上应采用的背景或优先级。', value: rule.guidance, onChange: guidance => onChange({ ...rule, guidance }), multiline: true }))
  }

  // —— 基于 props 最新状态的局部 Undo（PlaybookEditor.tsx 原机制；toast 用内联条）——
  function useUndoNotice() {
    const [notice, setNotice] = useState(null)
    const timer = useRef(null)
    const show = useCallback((message, undo) => {
      if (timer.current) clearTimeout(timer.current)
      setNotice({ message, undo })
      timer.current = setTimeout(() => setNotice(null), 8000)
    }, [])
    useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
    const dismiss = () => { if (timer.current) clearTimeout(timer.current); setNotice(null) }
    return { notice, show, dismiss }
  }

  // —— autosave（usePlaybookAutosave.ts 编译适配）：串行尾写 + expectedRevision ——
  function usePlaybookAutosave(onSaved) {
    const [status, setStatus] = useState('idle')
    const pending = useRef(new Map())
    const running = useRef(null)
    const timer = useRef(null)
    const savedCallback = useRef(onSaved)
    useEffect(() => { savedCallback.current = onSaved }, [onSaved])
    useEffect(() => {
      if (status !== 'saved') return
      const timeout = setTimeout(() => setStatus('idle'), 2000)
      return () => clearTimeout(timeout)
    }, [status])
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
            if (pending.current.get(change.id) === change) {
              pending.current.delete(change.id)
              savedCallback.current(saved)
            }
          }
          setStatus('saved')
          return true
        } catch (error) {
          setStatus('error')
          return false
        } finally {
          running.current = null
        }
      })()
      return running.current
    }, [])
    const schedule = useCallback(change => {
      pending.current.set(change.id, change)
      setStatus('saving')
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => { void flush() }, 800)
    }, [flush])
    const cancel = useCallback(id => {
      if (!pending.current.delete(id) || pending.current.size) return
      if (timer.current) clearTimeout(timer.current)
      timer.current = null
      if (!running.current) setStatus('idle')
    }, [])
    return { status, schedule, flush, cancel, resetStatus: () => setStatus('idle') }
  }

  const jbPane = { display: 'grid', gridTemplateColumns: 'minmax(220px, 300px) minmax(0, 1fr)', gap: 16, alignItems: 'start' }

  function ruleDisplayName(rule) { return rule.name.trim() || '未命名规则' }

  function PlaybookEditor({ content, onChange, selectedRuleId, onSelectRule, disabled }) {
    const [expandedTopics, setExpandedTopics] = useState(() => new Set(content.topics.map(topic => topic.id)))
    const [ruleTab, setRuleTab] = useState('details')
    const ungroupedRules = content.rules ?? []
    const rules = [...ungroupedRules, ...content.topics.flatMap(topic => topic.rules)]
    const selectedRule = rules.find(rule => rule.id === selectedRuleId) ?? rules[0]
    const { notice, show, dismiss } = useUndoNotice()

    const addRule = topicId => {
      if (disabled) return
      const rule = createPlaybookRule(rules.length + 1)
      onChange({
        ...content,
        rules: topicId ? ungroupedRules : [...ungroupedRules, rule],
        topics: topicId ? content.topics.map(topic => (topic.id === topicId ? { ...topic, rules: [...topic.rules, rule] } : topic)) : content.topics,
      })
      if (topicId) setExpandedTopics(current => new Set([...current, topicId]))
      onSelectRule(rule.id)
    }
    const addTopic = () => {
      if (disabled) return
      const id = `topic-${crypto.randomUUID()}`
      onChange({ ...content, topics: [...content.topics, { id, name: '新主题', rules: [] }] })
      setExpandedTopics(current => new Set([...current, id]))
    }
    const moveRule = (ruleId, target) => {
      if (disabled) return
      const next = movePlaybookRule(content, ruleId, target)
      if (next === content) return
      onChange(next)
      onSelectRule(ruleId)
      if (target.topicId) setExpandedTopics(current => new Set([...current, target.topicId]))
    }
    const deleteRule = ruleId => {
      if (disabled) return
      const remainingRules = ungroupedRules.filter(rule => rule.id !== ruleId)
      const topics = content.topics.map(topic => ({ ...topic, rules: topic.rules.filter(rule => rule.id !== ruleId) }))
      onChange({ ...content, rules: remainingRules, topics })
      if (selectedRule?.id !== ruleId) return
      const nextTopic = topics.find(topic => topic.rules.length > 0)
      onSelectRule(remainingRules[0]?.id ?? nextTopic?.rules[0]?.id ?? null)
    }
    const duplicateRule = ruleId => {
      if (disabled) return
      const source = rules.find(rule => rule.id === ruleId)
      if (!source) return
      const copy = { ...JSON.parse(JSON.stringify(source)), id: `rule-${crypto.randomUUID()}`, name: `${ruleDisplayName(source)}（副本）` }
      const insertCopy = siblings => siblings.flatMap(rule => (rule.id === ruleId ? [rule, copy] : [rule]))
      onChange({ ...content, rules: insertCopy(ungroupedRules), topics: content.topics.map(topic => ({ ...topic, rules: insertCopy(topic.rules) })) })
      const topic = content.topics.find(entry => entry.rules.some(rule => rule.id === ruleId))
      if (topic) setExpandedTopics(current => new Set([...current, topic.id]))
      onSelectRule(copy.id)
    }
    const removeTopic = topicId => {
      if (disabled) return
      const topic = content.topics.find(entry => entry.id === topicId)
      if (!topic) return
      onChange({ ...content, rules: [...ungroupedRules, ...topic.rules], topics: content.topics.filter(entry => entry.id !== topicId) })
    }
    const moveOutOfTopic = ruleId => moveRule(ruleId, { topicId: null })

    const replaceRule = next => onChange({
      ...content,
      rules: ungroupedRules.map(rule => (rule.id === next.id ? next : rule)),
      topics: content.topics.map(topic => ({ ...topic, rules: topic.rules.map(rule => (rule.id === next.id ? next : rule)) })),
    })

    // Undo 在后续编辑之后运行，读当时最新 props（原 updateRule 机制）。
    const latest = useRef({ content, onChange, onSelectRule, disabled })
    useEffect(() => { latest.current = { content, onChange, onSelectRule, disabled } })
    const updateRule = (ruleId, recipe) => {
      const current = latest.current
      if (current.disabled) return
      let found = false
      const apply = list => list.map(rule => { if (rule.id !== ruleId) return rule; found = true; return recipe(rule) })
      const next = {
        ...current.content,
        rules: apply(current.content.rules ?? []),
        topics: current.content.topics.map(topic => ({ ...topic, rules: apply(topic.rules) })),
      }
      if (!found) return
      current.onChange(next)
      current.onSelectRule(ruleId)
    }
    const replaceRuleWithUndo = (next, message, undo) => {
      replaceRule(next)
      show(message, () => {
        updateRule(next.id, undo)
        setRuleTab('positions')
      })
    }

    const ruleButton = (rule, topicId = null) => h('div', { key: rule.id, style: { display: 'flex', alignItems: 'center', gap: 4 } },
      h('button', { type: 'button', 'aria-pressed': selectedRule?.id === rule.id, title: ruleDisplayName(rule),
        style: { ...jbBtn, flex: 1, minWidth: 0, textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
          background: selectedRule?.id === rule.id ? 'var(--ds-surface-subtle, #e8eaed)' : undefined, paddingLeft: topicId ? 20 : 8 },
        disabled,
        onClick: () => onSelectRule(rule.id),
        draggable: !disabled,
        onDragStart: event => { event.dataTransfer.setData('application/x-juscite-playbook-rule', rule.id); event.dataTransfer.effectAllowed = 'move' } }),
      h('span', { style: { display: 'flex', gap: 2 } },
        h('button', { style: { ...jbBtn, padding: '2px 5px' }, title: '复制规则', disabled, onClick: () => duplicateRule(rule.id) }, '⧉'),
        topicId && h('button', { style: { ...jbBtn, padding: '2px 5px' }, title: '移出主题', disabled, onClick: () => moveOutOfTopic(rule.id) }, '⤴'),
        h('button', { style: { ...jbBtn, padding: '2px 5px' }, title: '删除规则', disabled, onClick: () => deleteRule(rule.id) }, '🗑')))

    return h('div', null,
      notice && h('div', { role: 'status', style: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, padding: '6px 10px', marginBottom: 8, background: 'var(--ds-surface-subtle, #e8eaed)', borderLeft: '3px solid var(--ds-accent, #1a73e8)', borderRadius: 4 } },
        h('span', null, notice.message),
        h('button', { style: jbBtn, onClick: () => { notice.undo(); dismiss() } }, '撤销'),
        h('button', { style: jbBtn, onClick: dismiss }, '知道了')),
      h('div', { style: jbPane },
        h('section', { 'aria-label': '主题与规则', onDragOver: event => { if (event.dataTransfer.types.includes('application/x-juscite-playbook-rule')) event.preventDefault() },
          onDrop: event => { const id = event.dataTransfer.getData('application/x-juscite-playbook-rule'); if (id) moveRule(id, { topicId: null }) },
          style: { border: '1px solid var(--ds-border,#dadce0)', borderRadius: 8, padding: 10, maxHeight: 520, overflow: 'auto' } },
          h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 } },
            h('h2', { style: { fontSize: 13, margin: 0 } }, '规则'),
            h('span', { style: { display: 'flex', gap: 4 } },
              h('button', { style: jbBtn, disabled, onClick: () => addRule() }, '+ 规则'),
              h('button', { style: jbBtn, disabled, onClick: addTopic }, '+ 主题'))),
          rules.length === 0 && content.topics.length === 0 && h('p', { style: jbHelp }, '添加一条规则开始。'),
          ungroupedRules.map(rule => ruleButton(rule)),
          content.topics.map(topic => h('div', { key: topic.id, style: { marginTop: 6 } },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 4 } },
              h('button', { style: { ...jbBtn, padding: '2px 6px' }, 'aria-expanded': expandedTopics.has(topic.id),
                onClick: () => setExpandedTopics(current => { const next = new Set(current); if (next.has(topic.id)) next.delete(topic.id); else next.add(topic.id); return next }) },
                expandedTopics.has(topic.id) ? '▾' : '▸'),
              h('input', { value: topic.name, 'aria-label': '主题名称', disabled,
                style: { ...jbInput, fontWeight: 600 },
                onChange: event => onChange({ ...content, topics: content.topics.map(item => (item.id === topic.id ? { ...item, name: event.target.value } : item)) }) }),
              h('button', { style: { ...jbBtn, padding: '2px 5px' }, title: '添加规则到主题', disabled, onClick: () => addRule(topic.id) }, '+'),
              h('button', { style: { ...jbBtn, padding: '2px 5px' }, title: '删除主题（保留规则）', disabled, onClick: () => removeTopic(topic.id) }, '🗑')),
            expandedTopics.has(topic.id) && h('div', { style: { marginTop: 4 } }, topic.rules.map(rule => ruleButton(rule, topic.id)))))),
        h('section', { 'aria-label': '规则编辑器', style: { border: '1px solid var(--ds-border,#dadce0)', borderRadius: 8, padding: 12, maxHeight: 520, overflow: 'auto' } },
          selectedRule && h('fieldset', { disabled, style: { border: 0, padding: 0, margin: 0 } },
            h('div', { style: { display: 'flex', alignItems: 'start', justifyContent: 'space-between', gap: 10 } },
              h('div', { style: { minWidth: 0, flex: 1 } },
                h('label', { style: jbLabel }, '规则'),
                h('textarea', { rows: 1, value: selectedRule.name, placeholder: '未命名规则',
                  style: { ...jbInput, fontSize: 17, resize: 'none' },
                  onChange: event => replaceRule({ ...selectedRule, name: event.target.value.replace(/\s*\n\s*/g, ' ') }),
                  onKeyDown: event => { if (event.key === 'Enter') event.preventDefault() } }))),
            h('div', { role: 'group', 'aria-label': '规则分区', style: { display: 'flex', flexWrap: 'wrap', gap: 6, margin: '10px 0' } },
              RULE_FORM_TABS.map(tabItem => h('button', { key: tabItem.id, style: { ...jbBtn, fontWeight: ruleTab === tabItem.id ? 700 : 400,
                background: ruleTab === tabItem.id ? 'var(--ds-surface-subtle, #e8eaed)' : undefined },
                onClick: () => setRuleTab(tabItem.id) }, tabItem.label))),
            h(PlaybookRuleForm, { key: selectedRule.id, tab: ruleTab, rule: selectedRule, disabled,
              onChange: replaceRule, onUndoableChange: replaceRuleWithUndo })),
          !selectedRule && h('p', { style: jbHelp }, disabled ? '这个规则库还没有规则。' : '添加一条规则开始构建规则库。'))))
  }

  // —— RulebookDraftPanel（A0325）：生成→预览/修改（问题/prompt/format/tags/rationale）→确认保存 ——
  function RulebookDraftPanel({ documents, onSaved }) {
    const [form, setForm] = useState({ documentType: '合同', sampleDocumentId: '', revision: '', count: 8, extraRequirements: '' })
    const [draft, setDraft] = useState(null)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const [notice, setNotice] = useState('')
    const generate = async () => {
      setBusy(true); setError(''); setNotice('')
      try {
        const result = await playbooksApi('rulebooks/generate', {
          documentType: form.documentType,
          ...(form.sampleDocumentId ? { sampleDocumentId: form.sampleDocumentId, revision: form.revision === '' ? undefined : Number(form.revision) } : {}),
          count: Number(form.count) || 8,
          extraRequirements: form.extraRequirements,
        })
        setDraft(result)
        setNotice(result.notice || '')
      } catch (failure) { setError(failure.message) } finally { setBusy(false) }
    }
    const patchFaq = (index, patch) => setDraft(current => ({ ...current, faqs: current.faqs.map((faq, i) => (i === index ? { ...faq, ...patch } : faq)) }))
    const confirm = async () => {
      setBusy(true); setError('')
      try {
        const result = await playbooksApi('rulebooks/confirm', { draftId: draft.draftId, title: draft.title, faqs: draft.faqs })
        setNotice(`已保存为规则库「${result.playbook.name}」（id=${result.playbook.id}），列可被 run_playbook 消费。`)
        setDraft(null)
        if (onSaved) onSaved(result.playbook)
      } catch (failure) { setError(failure.message) } finally { setBusy(false) }
    }
    return h('section', { 'aria-label': '规则簿生成', style: jbCard },
      h('h3', { style: { fontSize: 14, margin: '0 0 8px' } }, '规则簿生成（无指南时从样例文档起草）'),
      h('div', { style: { display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' } },
        h(Field, { label: '文书类型', value: form.documentType, onChange: documentType => setForm({ ...form, documentType }) }),
        h('div', { style: jbField }, h('label', { style: jbLabel }, '样本文书（可选）'),
          h('select', { value: form.sampleDocumentId, style: jbInput, onChange: event => setForm({ ...form, sampleDocumentId: event.target.value }) },
            h('option', { value: '' }, '不使用样本'),
            documents.map(item => h('option', { value: item.id, key: item.id }, item.title + (item.revision ? ` · V${item.revision}` : ''))))),
        h(Field, { label: '样本版本（可选）', value: form.revision, onChange: revision => setForm({ ...form, revision }) }),
        h(Field, { label: '条目数（1–50）', value: String(form.count), onChange: count => setForm({ ...form, count }) }),
        h(Field, { label: '附加要求（可选）', value: form.extraRequirements, onChange: extraRequirements => setForm({ ...form, extraRequirements }) })),
      h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
        h('button', { style: jbBtn, disabled: busy, onClick: generate }, busy ? '生成中…' : '生成草稿'),
        draft && h('button', { style: jbBtn, disabled: busy, onClick: confirm }, '确认保存为规则库'),
        draft && h('button', { style: jbBtn, disabled: busy, onClick: () => setDraft(null) }, '丢弃草稿')),
      error && h('p', { className: 'jd-error', role: 'alert', style: { marginTop: 8 } }, error),
      notice && h('p', { className: 'jd-notice', role: 'status', style: { marginTop: 8 } }, notice),
      draft && h('div', { style: { marginTop: 10 } },
        h('p', { style: jbHelp },
          `草稿 ${draft.draftId} · source=${draft.source} · 条目 ${draft.faqs.length}`,
          draft.sample_range && draft.sample_range.total > 0 ? ` · 样本读取 0-${draft.sample_range.used} / ${draft.sample_range.total} 字符（超出部分未读取）` : ' · 无样本'),
        h(Field, { label: '规则簿标题', value: draft.title, onChange: title => setDraft(current => ({ ...current, title })) }),
        draft.faqs.map((faq, index) => h('fieldset', { key: faq.id, style: { ...jbCard, marginBottom: 8 } },
          h('legend', null, `条目 ${index + 1}${faq.formatWasUnknown ? '（未知格式已回退为文本，可编辑）' : ''}`),
          h('div', { style: { display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' } },
            h(Field, { label: '问题', value: faq.question, onChange: question => patchFaq(index, { question }) }),
            h(Field, { label: '列名（中文不截断）', value: faq.column_name, onChange: column_name => patchFaq(index, { column_name }) }),
            h('div', { style: jbField }, h('label', { style: jbLabel }, '格式'),
              h('select', { value: faq.format, style: jbInput, onChange: event => patchFaq(index, { format: event.target.value }) },
                FORMATS.map(formatItem => h('option', { value: formatItem, key: formatItem }, formatItem)))),
            h('div', { style: jbField }, h('label', { style: jbLabel }, '严重度'),
              h('select', { value: faq.severity, style: jbInput, onChange: event => patchFaq(index, { severity: event.target.value }) },
                ['info', 'warning', 'error'].map(severity => h('option', { value: severity, key: severity }, severity)))),
            h(Field, { label: '类别', value: faq.category, onChange: category => patchFaq(index, { category }) }),
            h(Field, { label: 'tags（逗号分隔）', value: (faq.tags || []).join(', '), onChange: value => patchFaq(index, { tags: value.split(',').map(tag => tag.trim()).filter(Boolean) }) })),
          h(Field, { label: 'prompt', value: faq.prompt, onChange: prompt => patchFaq(index, { prompt }), multiline: true }),
          h(Field, { label: 'rationale', value: faq.rationale, onChange: rationale => patchFaq(index, { rationale }), multiline: true })))))
  }

  // —— PlaybookPage：列表 + 导入指南编译 / 运行审查 / 规则簿生成 三个动作 ——
  function PlaybookPage() {
    const [items, setItems] = useState([])
    const [documents, setDocuments] = useState([])
    const [selected, setSelected] = useState(null)
    const [notice, setNotice] = useState(''), [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const [importForm, setImportForm] = useState({ documentId: '', revision: '', name: '' })
    const [importJob, setImportJob] = useState(null)
    const [runForm, setRunForm] = useState({ playbookId: '', documentId: '', reviewMode: 'strict', reviewScope: 'full' })
    const [runJob, setRunJob] = useState(null)
    const [runs, setRuns] = useState([])
    const [showRulebook, setShowRulebook] = useState(false)
    const autosave = usePlaybookAutosave(saved => {
      setSelected(current => (current && current.id === saved.id ? saved : current))
      setItems(current => current.map(item => (item.id === saved.id ? saved : item)))
    })

    const refresh = useCallback(async () => {
      const [list, docs] = await Promise.all([playbooksApi('playbooks/list'), playbooksApi('documents')])
      setItems(list)
      setDocuments((docs.documents || []).filter(item => /\.docx$/i.test(item.attachment_path || item.title || '') || item.docx_available))
      return list
    }, [])
    useEffect(() => { refresh().catch(failure => setError(failure.message)) }, [refresh])

    const pollImport = async importId => {
      for (;;) {
        const row = await playbooksApi('playbooks/import?id=' + encodeURIComponent(importId))
        if (row.status !== 'running') return row
        await new Promise(resolve => setTimeout(resolve, 800))
      }
    }
    const doImport = async replaceId => {
      setBusy(true); setError(''); setNotice('')
      try {
        if (importForm.revision !== '' && importForm.revision !== undefined) {
          // 排队后源件升版仍按导入时固定 revision 编译：revision 随请求冻结（P03-W03）。
        }
        const started = await playbooksApi('playbooks/import-compile', {
          documentId: importForm.documentId,
          ...(importForm.revision !== '' ? { revision: Number(importForm.revision) } : {}),
          ...(importForm.name.trim() ? { name: importForm.name.trim() } : {}),
          ...(replaceId ? { playbookId: replaceId } : {}),
        })
        setImportJob(started.import)
        const finished = await pollImport(started.import.id)
        setImportJob(finished)
        if (finished.status === 'completed') {
          setNotice(finished.error ? `导入完成但有提示：${finished.error}` : `编译完成：${started.playbook?.name || finished.name || ''}`)
          if (started.playbook) { setSelected(started.playbook); setItems(await refresh()) }
        } else {
          setError(`导入失败（${finished.stage}）：${finished.error || '未知原因'}；未发布任何规则。`)
        }
        setImportJob(null)
      } catch (failure) { setError(failure.message) } finally { setBusy(false) }
    }

    const pollRun = async runId => {
      for (;;) {
        const row = await playbooksApi('playbooks/status?runId=' + encodeURIComponent(runId))
        if (row.status !== 'running') return row
        await new Promise(resolve => setTimeout(resolve, 800))
      }
    }
    const doRun = async () => {
      setBusy(true); setError(''); setNotice('')
      try {
        const run = await playbooksApi('playbooks/run', {
          playbookId: runForm.playbookId, documentId: runForm.documentId,
          reviewMode: runForm.reviewMode, reviewScope: runForm.reviewScope,
        })
        setRunJob(run)
        const finished = await pollRun(run.id)
        setRunJob(finished)
        setNotice(finished.status === 'completed' ? `审查完成：${finished.findings.length} 条发现${finished.editedRevision ? `，原生修订已写入 V${finished.editedRevision}（接受/拒绝走文书起草页修订区）` : '，未写文书'}` : `审查${finished.status}：${finished.error || ''}`)
        setRuns(await playbooksApi('playbooks/runs?playbookId=' + encodeURIComponent(runForm.playbookId)).then(value => value.items))
      } catch (failure) { setError(failure.message) } finally { setBusy(false) }
    }

    const editing = selected && selected.canEdit && !busy
    const changeContent = next => {
      setSelected(current => {
        if (!current) return current
        const updated = { ...current, content: next }
        autosave.schedule({ id: current.id, content: next, expectedRevision: current.revision })
        return updated
      })
    }

    const findingBadge = { not_applicable: '不适用', acceptable: '可接受', needs_review: '需复核', unacceptable: '不可接受', missing_required: '缺失必备', outside_scope: '超出范围' }
    const findingColor = { unacceptable: '#a13f3f', missing_required: '#92400e', needs_review: '#92400e', acceptable: '#277244', not_applicable: '#5f6368', outside_scope: '#5f6368' }

    return h('div', { className: 'jd-page', 'data-playbook-page': true },
      h('header', { className: 'jd-header' }, h('div', null,
        h('h1', null, '规则库（Playbook）'),
        h('p', { className: 'jd-muted' }, '导入中文审查指南编译为结构化规则；对文书发起逐规则审查；无指南时从样例文档生成规则簿。跨人分享未配置远端协作，仅本机可用。')),
        h('div', { className: 'jd-actions' },
          h('button', { style: jbBtn, onClick: () => setShowRulebook(current => !current) }, showRulebook ? '收起规则簿生成' : '规则簿生成'))),
      error && h('p', { className: 'jd-error', role: 'alert' }, error),
      notice && h('p', { className: 'jd-notice', role: 'status' }, notice),
      showRulebook && h(RulebookDraftPanel, { documents, onSaved: () => refresh().catch(() => {}) }),

      h('section', { 'aria-label': '导入指南编译', style: jbCard },
        h('h3', { style: { fontSize: 14, margin: '0 0 8px' } }, '导入指南编译'),
        h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
          h('select', { value: importForm.documentId, style: { ...jbInput, maxWidth: 280 }, disabled: busy,
            onChange: event => setImportForm({ ...importForm, documentId: event.target.value }) },
            h('option', { value: '' }, '选择指南 DOCX（源段标记 P1/T2R3C1）'),
            documents.map(item => h('option', { value: item.id, key: item.id }, item.title))),
          h('input', { value: importForm.revision, placeholder: '版本（默认最新）', 'aria-label': '指南版本', disabled: busy,
            style: { ...jbInput, width: 130 }, onChange: event => setImportForm({ ...importForm, revision: event.target.value }) }),
          h('input', { value: importForm.name, placeholder: '规则库名（可选）', 'aria-label': '规则库名', disabled: busy,
            style: { ...jbInput, width: 180 }, onChange: event => setImportForm({ ...importForm, name: event.target.value }) }),
          h('button', { style: jbBtn, disabled: busy || !importForm.documentId, onClick: () => doImport(false) }, '编译为新规则库'),
          selected && selected.canManageAccess && h('button', { style: jbBtn, disabled: busy || !importForm.documentId, onClick: () => doImport(selected.id) }, `替换「${selected.name}」内容`)),
        importJob && h('p', { style: jbHelp }, `导入 ${importJob.id} 进行中：${importJob.stage}…`)),

      h('section', { 'aria-label': '运行审查', style: jbCard },
        h('h3', { style: { fontSize: 14, margin: '0 0 8px' } }, '运行审查'),
        h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
          h('select', { value: runForm.playbookId, style: { ...jbInput, maxWidth: 220 }, disabled: busy,
            onChange: event => setRunForm({ ...runForm, playbookId: event.target.value }) },
            h('option', { value: '' }, '选择规则库'),
            items.map(item => h('option', { value: item.id, key: item.id }, `${item.name} · V${item.revision}`))),
          h('select', { value: runForm.documentId, style: { ...jbInput, maxWidth: 220 }, disabled: busy,
            onChange: event => setRunForm({ ...runForm, documentId: event.target.value }) },
            h('option', { value: '' }, '选择目标文书'),
            documents.map(item => h('option', { value: item.id, key: item.id }, item.title))),
          h('select', { value: runForm.reviewMode, disabled: busy, style: { ...jbInput, width: 120 }, onChange: event => setRunForm({ ...runForm, reviewMode: event.target.value }) },
            h('option', { value: 'strict' }, 'strict'), h('option', { value: 'permissive' }, 'permissive')),
          h('select', { value: runForm.reviewScope, disabled: busy, style: { ...jbInput, width: 120 }, onChange: event => setRunForm({ ...runForm, reviewScope: event.target.value }) },
            h('option', { value: 'full' }, 'full'), h('option', { value: 'issues' }, 'issues-only')),
          h('button', { style: jbBtn, disabled: busy || !runForm.playbookId || !runForm.documentId, onClick: doRun }, '发起审查')),
        runJob && h('p', { style: jbHelp }, `审查 ${runJob.id} 状态：${runJob.status}…`)),

      h('section', { 'aria-label': '规则库列表', style: jbCard },
        h('h3', { style: { fontSize: 14, margin: '0 0 8px' } }, '规则库 ', h('span', { style: jbHelp }, `共 ${items.length}`)),
        !items.length && h('p', { className: 'jd-muted' }, '还没有规则库。先导入指南编译，或用规则簿生成起草。'),
        h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 } },
          h('button', { style: jbBtn, disabled: !selected || busy, onClick: () => { setSelected(null); autosave.cancel(selected?.id) } }, '关闭编辑器'),
          selected && h('button', { style: jbBtn, disabled: busy, onClick: async () => { try { await autosave.flush() } catch {} } },
            `保存（autosave ${autosave.status === 'idle' ? '空闲' : autosave.status === 'saving' ? '保存中' : autosave.status === 'saved' ? '已保存' : '失败'}）`)),
        h('ul', { style: { listStyle: 'none', padding: 0, margin: 0 } }, items.map(item => h('li', { key: item.id, style: { padding: '6px 0', borderBottom: '1px solid var(--ds-border,#dadce0)', cursor: 'pointer', fontWeight: selected?.id === item.id ? 700 : 400 },
          onClick: () => { autosave.flush(); setSelected(item); setRuns([]) } },
          `${item.name} · V${item.revision} · ${item.kind === 'rulebook' ? '规则簿' : '指南编译'} · ${item.role}${item.canEdit ? '（可编辑）' : '（只读）'}`,
          h('span', { style: jbHelp }, ` 规则 ${(item.content?.rules || []).length}，主题 ${(item.content?.topics || []).length}，来源 ${item.sourceDocumentId ? `doc ${item.sourceDocumentId}@${item.sourceRevision}` : item.source || '手动'}`))))),

      selected && h('section', { 'aria-label': '规则库编辑器', 'data-playbook-editor': true, style: jbCard },
        h('h3', { style: { fontSize: 14, margin: '0 0 8px' } },
          `编辑：${selected.name} · V${selected.revision}`,
          h('span', { style: jbHelp }, selected.canEdit ? '（编辑中，autosave 串行保存）' : '（只读浏览）')),
        h(PlaybookEditor, { key: selected.id + ':' + selected.revision, content: selected.content, disabled: !editing,
          selectedRuleId: null, onSelectRule: () => {}, onChange: changeContent })),

      runs.length > 0 && h('section', { 'aria-label': '审查历史', style: jbCard },
        h('h3', { style: { fontSize: 14, margin: '0 0 8px' } }, '审查历史'),
        runs.map(run => h('article', { key: run.id, className: 'jd-change' },
          h('div', { className: 'jd-change-meta' }, h('strong', null, `${run.reviewScope} · ${run.reviewMode}`),
            h('span', null, `${run.status}${run.editedRevision ? ` · V${run.editedRevision}` : ''}`)),
          run.error && h('p', null, run.error),
          run.summary && h('p', null, run.summary),
          run.findings.map(finding => h('div', { key: finding.id, style: { borderTop: '1px solid var(--ds-border,#dadce0)', paddingTop: 6, marginTop: 6 } },
            h('strong', { style: { color: findingColor[finding.status] || undefined } }, `${findingBadge[finding.status] || finding.status} · ${finding.ruleName}`),
            finding.location && h('div', { className: 'jd-change-loc' }, finding.location),
            finding.quote && h('p', null, '引文：', finding.quote),
            h('p', null, finding.analysis),
            finding.suggestedText && h('p', null, '建议：', finding.suggestedText),
            finding.insertAfter && h('p', null, '插入位置（其后）：', finding.insertAfter),
            finding.edit && h('p', { style: jbHelp }, `原生修订 changeIds：${(finding.edit.changeIds || []).join('、') || '（未写入）'} · ${finding.edit.status || ''}`)))))),

      h('p', { className: 'jd-muted', style: { marginTop: 12, fontSize: 12 } },
        '规则导入成功不等于法律有效性已核；规则簿生成的列不构成现行法认证。'))
  }

  const PLAYBOOK_FORMATS = ['text', 'bulleted_list', 'number', 'currency', 'yes_no', 'date', 'tag', 'percentage']
  export { PlaybookPage, PlaybookEditor, PlaybookRuleForm, RulebookDraftPanel, movePlaybookRule, createPlaybookRule, describeSourceRefs, clauseUsageConflict, PLAYBOOK_FORMATS }
