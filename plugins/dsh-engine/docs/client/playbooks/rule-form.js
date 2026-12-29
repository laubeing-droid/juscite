// P04-W11：Playbook 规则表单、立场组与纯函数（movePlaybookRule / createPlaybookRule / clauseUsageConflict）。
import React from 'react'
import { DOCS_API_PREFIX } from '../../shared/constants.js'

const { createElement: h, useRef, useState } = React
const API = `/v1/dsh/plugin-api${DOCS_API_PREFIX}/`

export const PLAYBOOK_FORMATS = ['text', 'bulleted_list', 'number', 'currency', 'yes_no', 'date', 'tag', 'percentage']
export const RULE_FORM_TABS = [{ id: 'details', label: '概览' }, { id: 'positions', label: '立场' }, { id: 'escalation', label: '升级' }]
const POSITION_GROUPS = {
  standard: { dot: '#10b981', title: '标准立场', label: '标准', empty: '暂无。', usage: 'preferred' },
  fallbacks: { dot: '#f59e0b', title: '回退立场', label: '回退', empty: '暂无。', usage: 'illustrative' },
  unacceptable: { dot: '#ef4444', title: '不可接受立场', label: '不可接受', empty: '暂无。', usage: 'unacceptable' },
}
const USAGE_OPTIONS = [
  { value: 'illustrative', label: '示例' }, { value: 'preferred', label: '优先' },
  { value: 'verbatim', label: '逐字' }, { value: 'accepted', label: '既往接受' }, { value: 'unacceptable', label: '不可接受' },
]

export const jbField = { marginBottom: 12 }
export const jbLabel = { display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ds-text-muted, #5f6368)', marginBottom: 4 }
export const jbInput = { width: '100%', font: 'inherit', fontSize: 13, padding: '6px 8px', border: '1px solid var(--ds-border, #dadce0)', borderRadius: 4, background: 'var(--ds-surface-card, #fff)', color: 'var(--ds-text, #202124)', boxSizing: 'border-box' }
export const jbHelp = { fontSize: 12, color: 'var(--ds-text-muted, #5f6368)', marginTop: 4, lineHeight: 1.5 }
export const jbBtn = { font: 'inherit', fontSize: 12, padding: '5px 10px', border: '1px solid var(--ds-border, #dadce0)', borderRadius: 5, background: 'var(--ds-surface-card, #fff)', color: 'var(--ds-text, #202124)', cursor: 'pointer' }
export const jbCard = { border: '1px solid var(--ds-border, #dadce0)', borderRadius: 8, padding: 12, marginBottom: 12 }

export async function playbooksApi(action, body) {
  const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(API + action, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
  const value = JSON.parse(response.body)
  if (!response.ok || value.ok === false) throw new Error(value.error || value.message || '规则库操作未完成')
  return value
}

export function movePlaybookRule(content, ruleId, target) {
  const rootRules = content?.rules ?? [], topics = content?.topics ?? []
  const rule = [...rootRules, ...topics.flatMap((t) => t?.rules ?? [])].find((e) => e.id === ruleId)
  const destination = target.topicId === null ? rootRules : topics.find((t) => t.id === target.topicId)?.rules
  if (!rule || !destination || target.ruleId === ruleId) return content
  if (target.ruleId && !destination.some((e) => e.id === target.ruleId)) return content
  const next = destination.filter((e) => e.id !== ruleId)
  const index = target.ruleId ? next.findIndex((e) => e.id === target.ruleId) + (target.position === 'after' ? 1 : 0) : next.length
  next.splice(index, 0, rule)
  if (next.length === destination.length && next.every((e, i) => e === destination[i])) return content
  return {
    ...content,
    rules: target.topicId === null ? next : rootRules.filter((e) => e.id !== ruleId),
    topics: topics.map((t) => ({ ...t, rules: t.id === target.topicId ? next : (t?.rules ?? []).filter((e) => e.id !== ruleId) })),
  }
}

export function createPlaybookRule(index) {
  return { id: `rule-${crypto.randomUUID()}`, name: `新规则 ${index}`, concept: '描述这条规则要找的合同条款。', scope: 'clause', required: false, guidance: '', standard: null, fallbacks: [], unacceptable: [], conditions: [], actions: [], sourceRefs: [] }
}

export function clauseUsageConflict(kind, usage) {
  if (kind === 'unacceptable') return usage === 'illustrative' || usage === 'unacceptable' ? null : '与该「不可接受」立场冲突。'
  return usage === 'unacceptable' ? '与该「可接受」立场冲突。' : null
}

export function describeSourceRefs(refs) {
  return refs.map((ref) => {
    const p = /^P(\d+)$/.exec(ref)
    if (p) return `段落 ${p[1]}`
    const c = /^T(\d+)R(\d+)C(\d+)$/.exec(ref)
    return c ? `表格 ${c[1]}，行 ${c[2]}，单元格 ${c[3]}` : ref
  }).join('；')
}

export function Field({ label, help, value, onChange, multiline, rows = 2 }) {
  const id = useRef(`jb-f-${Math.random().toString(36).slice(2)}`).current
  return h('div', { style: jbField }, h('label', { htmlFor: id, style: jbLabel }, label),
    multiline ? h('textarea', { id, value, rows, style: { ...jbInput, resize: 'vertical' }, onChange: (e) => onChange(e.target.value) }) : h('input', { id, value, style: jbInput, onChange: (e) => onChange(e.target.value) }),
    help ? h('p', { style: jbHelp }, help) : null)
}

export function SelectField({ label, help, value, options, onChange }) {
  const id = useRef(`jb-s-${Math.random().toString(36).slice(2)}`).current
  return h('div', { style: jbField }, h('label', { htmlFor: id, style: jbLabel }, label),
    h('select', { id, value, style: jbInput, onChange: (e) => onChange(e.target.value) }, options.map((o) => h('option', { value: o.value, key: o.value }, o.label))),
    help ? h('p', { style: jbHelp }, help) : null)
}

const parseLines = (t) => t.split('\n').map((l) => l.trim()).filter(Boolean)
function ConditionsField({ value, onChange }) {
  const [textValue, setTextValue] = useState(() => value.join('\n')), [synced, setSynced] = useState(value)
  if (synced !== value) { setSynced(value); if (parseLines(textValue).join('\n') !== value.join('\n')) setTextValue(value.join('\n')) }
  return h('div', { style: jbField }, h('label', { style: jbLabel }, '仅当满足以下条件时适用'),
    h('textarea', { value: textValue, rows: 2, style: { ...jbInput, resize: 'vertical', minHeight: 52 }, onChange: (e) => { setTextValue(e.target.value); const next = parseLines(e.target.value); if (next.join('\n') !== value.join('\n')) onChange(next) } }),
    h('p', { style: jbHelp }, '每行一个条件。规则总是适用时留空。'))
}

const savedActions = (rows) => rows.filter((r) => r.instruction.trim())
const sameActions = (a, b) => a.length === b.length && a.every((r, i) => r.scenario === b[i].scenario && r.instruction === b[i].instruction)
function EscalationField({ value, onChange, disabled }) {
  const [rows, setRows] = useState(value), [synced, setSynced] = useState(value)
  if (synced !== value) { setSynced(value); if (!sameActions(savedActions(rows), value)) setRows(value) }
  const commit = (next) => { setRows(next); const saved = savedActions(next); if (!sameActions(saved, value)) onChange(saved) }
  const addEscalation = () => commit([...rows, { scenario: '', instruction: '' }])
  if (rows.length === 0) return h('div', { style: { ...jbCard, textAlign: 'center' } }, h('p', { style: jbHelp }, '描述审查可能遇到的情况及届时做法。「那么」填完才会保存。'), h('button', { style: jbBtn, disabled, onClick: addEscalation }, '+ 添加升级动作'))
  return h('div', null, rows.map((row, index) => h('fieldset', { key: index, style: jbCard }, h('legend', null, `升级 ${index + 1}`),
    h('div', { style: { display: 'flex', gap: 6, justifyContent: 'flex-end', marginBottom: 6 } },
      h('button', { style: jbBtn, disabled, onClick: () => commit([...rows.slice(0, index + 1), { ...row }, ...rows.slice(index + 1)]) }, '复制'),
      h('button', { style: jbBtn, disabled, onClick: () => commit(rows.filter((_, i) => i !== index)) }, '删除')),
    h(Field, { label: '当', value: row.scenario, onChange: (scenario) => commit(rows.map((r, i) => (i === index ? { ...r, scenario } : r))) }),
    h(Field, { label: '那么', value: row.instruction, onChange: (instruction) => commit(rows.map((r, i) => (i === index ? { ...r, instruction } : r))), multiline: true }))),
    h('button', { style: jbBtn, disabled, onClick: addEscalation }, '+ 添加升级动作'))
}

const positionsOf = (rule, kind) => (kind === 'standard' ? (rule.standard ? [rule.standard] : []) : rule[kind])
const withPositions = (rule, kind, positions) => (kind === 'standard' ? { ...rule, standard: positions[0] ?? null } : { ...rule, [kind]: positions })
const insertAt = (items, index, item) => { const next = [...items]; next.splice(Math.min(index, next.length), 0, item); return next }
const positionLabel = (kind, index) => (kind === 'standard' ? POSITION_GROUPS[kind].label : `${POSITION_GROUPS[kind].label} ${index + 1}`)

function PositionCard({ kind, group, position, index, total, disabled, onPatchPos, onMove, onRemove, onAddClause, onPatchClause, onRemoveClause }) {
  return h('div', { style: { ...jbCard, marginBottom: 8 } },
    h('div', { style: { display: 'flex', alignItems: 'center', gap: 6 } },
      kind !== 'standard' && h('span', { style: { fontSize: 12, color: 'var(--ds-text-muted,#5f6368)' } }, `${index + 1}.`),
      h('input', { 'aria-label': `${positionLabel(kind, index)}名称`, value: position.name, placeholder: positionLabel(kind, index), style: { ...jbInput, fontWeight: 600 }, onChange: (e) => onPatchPos({ name: e.target.value }) }),
      h('button', { style: jbBtn, disabled: disabled || index === 0, onClick: () => onMove(-1) }, '↑'),
      h('button', { style: jbBtn, disabled: disabled || index === total - 1, onClick: () => onMove(1) }, '↓'),
      h('button', { style: jbBtn, disabled, onClick: onRemove }, '删除')),
    h(Field, { label: '判定标准', value: position.criteria, onChange: (criteria) => onPatchPos({ criteria }), multiline: true }),
    h('div', null,
      h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } },
        h('span', { style: jbLabel }, '样例条款'), h('button', { style: jbBtn, disabled, onClick: () => onAddClause(group.usage) }, '+ 添加条款')),
      position.sampleClauses.map((clause, ci) => {
        const conflict = clauseUsageConflict(kind, clause.usage)
        return h('div', { key: ci, style: { border: '1px solid var(--ds-border,#dadce0)', borderRadius: 6, padding: 8, marginTop: 6 } },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 } },
            h('span', { style: { fontSize: 12, color: 'var(--ds-text-muted,#5f6368)' } }, `条款 ${ci + 1}`),
            h('select', { 'aria-label': `条款 ${ci + 1} 用法`, value: clause.usage, style: { ...jbInput, width: 'auto' }, onChange: (e) => onPatchClause(ci, { usage: e.target.value }) }, USAGE_OPTIONS.map((o) => h('option', { value: o.value, key: o.value }, o.label))),
            h('button', { style: jbBtn, 'aria-label': `删除条款 ${ci + 1}`, disabled, onClick: () => onRemoveClause(ci) }, '×')),
          h('textarea', { value: clause.text, rows: 3, style: { ...jbInput, resize: 'vertical' }, onChange: (e) => onPatchClause(ci, { text: e.target.value }) }),
          conflict && h('p', { style: { fontSize: 12, color: '#92400e', margin: '4px 0 0' } }, conflict))
      })))
}

function PositionGroup({ kind, rule, onChange, onUndoableChange, disabled }) {
  const group = POSITION_GROUPS[kind], positions = positionsOf(rule, kind), canAdd = kind !== 'standard' || positions.length === 0
  const setPositions = (next) => onChange(withPositions(rule, kind, next))
  const patchAt = (idx, patch) => setPositions(positions.map((p, i) => (i === idx ? { ...p, ...patch } : p)))
  const removePosition = (idx) => {
    const removed = positions[idx], next = withPositions(rule, kind, positions.filter((_, i) => i !== idx))
    if (!removed.criteria.trim() && removed.sampleClauses.length === 0) { onChange(next); return }
    onUndoableChange(next, `已删除${positionLabel(kind, idx)}。`, (latest) => { const cur = positionsOf(latest, kind); return kind === 'standard' && cur.length ? latest : withPositions(latest, kind, insertAt(cur, idx, removed)) })
  }
  const movePosition = (idx, offset) => { const next = [...positions]; [next[idx], next[idx + offset]] = [next[idx + offset], next[idx]]; setPositions(next) }
  const removeClause = (pi, ci) => {
    const removed = positions[pi].sampleClauses[ci]
    const next = withPositions(rule, kind, positions.map((e, i) => (i === pi ? { ...e, sampleClauses: e.sampleClauses.filter((_, j) => j !== ci) } : e)))
    if (!removed.text.trim()) { onChange(next); return }
    onUndoableChange(next, `已从${positionLabel(kind, pi)}删除条款 ${ci + 1}。`, (latest) => {
      const cur = positionsOf(latest, kind)
      return !cur[pi] ? latest : withPositions(latest, kind, cur.map((e, i) => (i === pi ? { ...e, sampleClauses: insertAt(e.sampleClauses, ci, removed) } : e)))
    })
  }
  return h('section', { style: { ...jbCard, background: 'rgba(127,127,127,0.06)' } },
    h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 } },
      h('h4', { style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, margin: '0 0 6px' } }, h('span', { style: { width: 8, height: 8, borderRadius: '50%', background: group.dot, display: 'inline-block' } }), group.title),
      canAdd && h('button', { style: jbBtn, disabled, onClick: () => setPositions([...positions, { name: group.label, criteria: '', sampleClauses: [] }]) }, '+ 添加')),
    positions.length === 0 ? h('p', { style: jbHelp }, group.empty) : positions.map((pos, idx) => h(PositionCard, {
      key: idx, kind, group, position: pos, index: idx, total: positions.length, disabled,
      onPatchPos: (patch) => patchAt(idx, patch), onMove: (off) => movePosition(idx, off), onRemove: () => removePosition(idx),
      onAddClause: (usage) => patchAt(idx, { sampleClauses: [...pos.sampleClauses, { text: '', usage, sourceRefs: [] }] }),
      onPatchClause: (ci, patch) => patchAt(idx, { sampleClauses: pos.sampleClauses.map((c, j) => (j === ci ? { ...c, ...patch } : c)) }),
      onRemoveClause: (ci) => removeClause(idx, ci),
    })))
}

export function PlaybookRuleForm({ tab, rule, onChange, onUndoableChange, disabled }) {
  if (tab === 'positions') return h('div', null, ['standard', 'fallbacks', 'unacceptable'].map((kind) => h(PositionGroup, { key: kind, kind, rule, onChange, onUndoableChange, disabled })))
  if (tab === 'escalation') return h(EscalationField, { value: rule.actions, onChange: (actions) => onChange({ ...rule, actions }), disabled })
  return h('div', null,
    rule.sourceRefs.length > 0 && h('p', { style: { ...jbHelp, marginBottom: 8, overflowWrap: 'anywhere' } }, '来源：', describeSourceRefs(rule.sourceRefs),
      h('button', { style: { ...jbBtn, marginLeft: 8 }, onClick: () => window.dispatchEvent(new CustomEvent('juscite-docs-locate-source', { detail: { sourceRef: rule.sourceRefs[0] } })) }, '定位')),
    h('div', { style: { display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' } },
      h(SelectField, { label: '作用范围', value: rule.scope, onChange: (scope) => onChange({ ...rule, scope }), options: [{ value: 'clause', label: '条款' }, { value: 'agreement', label: '整份协议' }], help: '选择这条规则适用于单个条款还是整份协议。' }),
      h(SelectField, { label: '要求', value: rule.required ? 'required' : 'optional', onChange: (v) => onChange({ ...rule, required: v === 'required' }), options: [{ value: 'optional', label: '可选' }, { value: 'required', label: '必备' }], help: rule.required ? '合同缺少该条款时，审查会标记缺失并建议补入条款。' : '合同缺少该条款时，审查不作标记。' })),
    h(Field, { label: '要识别的概念', help: '描述条款，便于审查在任何合同中找到它。', value: rule.concept, onChange: (concept) => onChange({ ...rule, concept }), multiline: true }),
    h(ConditionsField, { value: rule.conditions, onChange: (conditions) => onChange({ ...rule, conditions }) }),
    h(Field, { label: '补充指引', help: '审查在这条规则上应采用的背景或优先级。', value: rule.guidance, onChange: (guidance) => onChange({ ...rule, guidance }), multiline: true }))
}
