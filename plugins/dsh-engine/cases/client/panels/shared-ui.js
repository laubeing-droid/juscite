/* Extracted panel module: shared-ui.js */
import { createBriefTools } from '../brief-tools.js'

export const React = require('react')
export const h = React.createElement
export const { BriefCorrection, OpinionButton } = createBriefTools(React)
export const { useState, useEffect, useRef } = React
const API = '/v1/dsh/plugin-api/api/juscite-cases'
export const color = { text: 'var(--ds-text)', muted: 'var(--ds-text-muted)', border: 'var(--ds-border)', card: 'var(--ds-panel)', background: 'var(--ds-background)', danger: 'var(--ds-danger)' }
export const control = { font: 'inherit', color: color.text, background: color.card, border: `1px solid ${color.border}`, borderRadius: 6, padding: '7px 10px', minHeight: 34 }
export const primaryControl = { ...control, background: 'var(--ds-accent)', color: 'var(--ds-accent-foreground)', borderColor: 'var(--ds-accent)' }
export const leadCell = { padding: '12px 8px', textAlign: 'left', borderBottom: '1px solid var(--ds-border)', verticalAlign: 'top' }
export const button = (label, onClick, disabled = false, more = {}) => h('button', { type: 'button', onClick, disabled, style: { ...control, cursor: disabled ? 'default' : 'pointer', opacity: disabled ? .55 : 1 }, ...more }, label)
export async function api(path, body) {
    const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(API + path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
    let result
    try { result = JSON.parse(response.body || '{}') } catch { throw new Error('未收到可读取的响应，请重试') }
    if (!response.ok) {
      const error = new Error(typeof result.error === 'string' ? result.error : result.error?.message || result.message || '操作未完成')
      error.status=response.status;error.payload = result; throw error
    }
    return result
  }
export function downloadContractFile(file) {
    const bytes=file.base64?Uint8Array.from(atob(file.base64),c=>c.charCodeAt(0)):file.text
    const url=URL.createObjectURL(new Blob([bytes],{type:file.contentType}))
    const link=document.createElement('a')
    link.href=url;link.download=file.filename;link.click()
    setTimeout(()=>URL.revokeObjectURL(url),1000)
  }
export const money = (cents) => { const value = BigInt(cents || 0), abs = value < 0n ? -value : value; return `${value < 0n ? '-' : ''}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}` }
export const centsTextOf = (value, label = '金额') => {
    if (!/^\d+(?:\.\d{1,2})?$/.test(value)) throw new Error(`${label}请填写非负金额，最多两位小数`)
    const [whole, fraction = ''] = value.split('.')
    return String(BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0')))
  }
export const centsOf = (value) => {
    const cents = Number(centsTextOf(value, '标的额'))
    if (!Number.isSafeInteger(cents)) throw new Error('金额超出当前表单精确范围')
    return cents
  }
export const statusNames = { draft: '草稿', active: '在办', closed: '已结案', archived: '已归档' }
export const fresh = () => ({ title: '', party: '', caseNo: '', owner: '', case_type: 'civil_first', cause: '', court: '', procedure_code: '', our_role: '', opponent: '', amount: '', agency_fee: '', opened_on: new Date().toLocaleDateString('sv-SE'), closed_on: '', case_status: 'draft', conflictReviewed: false, conflictReason: '', firstNote: '' })
export const WAPI = '/v1/dsh/plugin-api/api/juscite-workspace'
export const ocrState = { queued: '排队中', running: '识别中', stopped: '已停止', completed: '完成', partial: '部分完成', failed: '失败' }
export const ocrRow = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, margin: '8px 0' }
export const ocrText = { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 270, overflow: 'auto' }
export const leadStyles = `.jc-leads{height:100%;overflow:auto;padding:24px;color:var(--ds-text);background:var(--ds-background)}.jc-leads *{box-sizing:border-box}.jc-leads input,.jc-leads select,.jc-leads textarea{font:inherit;color:inherit;background:var(--ds-panel);border:1px solid var(--ds-border);border-radius:6px;padding:8px 10px;min-height:36px}.jc-leads label{display:grid;gap:6px}.jc-leads .muted{color:var(--ds-text-muted);line-height:1.6}.jc-leads .actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.jc-leads .fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:15px}.jc-leads .board{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:16px;margin-top:22px}.jc-leads .column{min-width:0;border-top:2px solid var(--ds-border);padding-top:12px}.jc-leads .lead{border-bottom:1px solid var(--ds-border);padding:15px 0}.jc-leads h1{font-size:24px;margin:0;font-weight:600}.jc-leads h2{font-size:18px;font-weight:550}.jc-leads .danger{color:var(--ds-danger)}.jc-leads .primary{background:var(--ds-accent);color:var(--ds-accent-foreground);border-color:var(--ds-accent)}@media(max-width:1000px){.jc-leads .board{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:650px){.jc-leads{padding:16px}.jc-leads .board,.jc-leads .fields{grid-template-columns:1fr}}`
export const METHOD_REFS = {
    use_case_triage: 'packaging/assets-src/skills/compliance_review/references/use-case-triage.md',
    policy_monitor: 'packaging/assets-src/skills/compliance_review/references/policy-monitor.md',
    policy_diff: 'packaging/assets-src/skills/compliance_review/references/policy-diff.md',
    legal_syllogism: 'packaging/assets-src/skills/legal-syllogism/SKILL.md',
    regulation_implementation: '（N009 内建闸：起草→拟公告→发布证据→实施；无发布证据只记待实施）',
  }
export const commLine=(...children)=>h('div',{style:{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap',marginBlock:8}},...children)
export function useCommunication(initial={}){
    const [fields,set]=useState(initial),[error,report]=useState(''),[busy,lock]=useState(false)
    const value=(name,v)=>set(prev=>({...prev,[name]:v}))
    const input=(name,label,type='text')=>h('label',{key:name},label+' ',
      h(type==='textarea'?'textarea':'input',{style:control,type,value:fields[name]??'',autoComplete:type==='password'?'new-password':'off',
        onChange:e=>value(name,e.target.value)}))
    const select=(name,label,options)=>h('label',null,label+' ',h('select',{style:control,value:fields[name]||'',onChange:e=>value(name,e.target.value)},
      ...options.map(id=>h('option',{key:id,value:id},id))))
    const run=async fn=>{report('');lock(true);try{await fn()}catch(e){report(e.message)}finally{lock(false)}}
    const act=(label,fn,disabled=false)=>button(label,()=>run(fn),busy||disabled)
    return {input,select,run,act,fields,value,error:error&&h('p',{role:'alert'},error)}
  }
export const entryBox=(label,value,change,type='text',disabled=false)=>h('label',{key:label},label,h('input',{style:control,type,value:value??'',disabled,onChange:e=>change(e.target.value)}))
export const pickOne=(label,value,change,items,disabled=false)=>h('label',{key:label},label,h('select',{style:control,value:value||'',disabled,onChange:e=>change(e.target.value)},
    h('option',{value:''},'请选择'),...items.map(([key,title])=>h('option',{key,value:key},title))))
export const ddLine={display:'flex',flexWrap:'wrap',alignItems:'center',gap:8,margin:'10px 0'}
export const ddInput=(name,label,rest={})=>h('label',{style:{display:'grid',gap:4}},label,h('input',{name,style:control,...rest}))
export const ddSubmit=(label,busy)=>h('button',{type:'submit',disabled:busy,style:primaryControl},label)
export const ddSelect=(name,items,attrs={})=>h('select',{name,style:control,...attrs},
    items.map(([value,title])=>h('option',{key:value,value},title)))
export const ddForm=submit=>event=>{event.preventDefault();submit(new FormData(event.currentTarget))}
