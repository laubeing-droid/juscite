import React, { useEffect, useState } from 'react'
import { createLawApi } from './law-api.js'
const reasons = {short:'正文不足 300 字符','missing-sections':'有效节不足四节','plan-only':'仅有规划',
  'trailing-announcement':'末段仍在播报',unfinished:'回合未正常交付','no-turn':'未取得最终回合'}
const labels = {unread:'未读',unreadable:'无法读','non-official':'非官网或官网身份未核','database-unverified':'未核权威数据库'}
const providers = {'not-configured':'服务未配置',unreachable:'服务不可达','no-results':'未检索到结果','not-used':'未记录检索',candidates:'仅作发现线索'}
const bridge = createLawApi((...args) => (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(...args))

export function DeliveryLookup({ lawApi }) {
  const [runId, run] = useState('')
  const [caseId, select] = useState('')
  const [lookup, set] = useState(null)
  return <details><summary>按调研编号核对交付状态</summary>
    <label>调研编号 <input value={runId} onChange={e=>run(e.target.value)}/></label>
    <label>案件编号（独立调研留空） <input value={caseId} onChange={e=>select(e.target.value)}/></label>
    <button disabled={!runId.trim()} onClick={()=>set({runId:runId.trim(),caseId:caseId.trim()})}>查看报告</button>
    {lookup && <DeliveryPanel key={JSON.stringify(lookup)} {...lookup} lawApi={lawApi}/>}
  </details>
}

export function DeliveryPanel({ runId, caseId, lawApi=bridge }) {
  const [data, set] = useState(null)
  const [busy, pending] = useState(false)
  const [error, warn] = useState('')
  const [refresh, reload] = useState(0)
  const [consent, agree] = useState(false)
  useEffect(() => {
    let live = true, timer
    const poll = async () => {
      try {
        const value = await lawApi.delivery('status', {runId,caseId})
        if (!live) return
        set(value)
        if (value.busy) timer = setTimeout(poll, 1500)
      } catch (e) { if (live) { set(null); warn(e.message || '交付服务不可用') } }
    }
    void poll()
    return () => { live = false; clearTimeout(timer) }
  }, [runId, caseId, refresh, lawApi])
  async function act(op) {
    pending(true)
    warn('')
    try { await lawApi.delivery(op, {runId,caseId,turnId:data.turnId,consent}) }
    catch (e) { warn(e.message) }
    finally { agree(false); pending(false); reload(x=>x+1) }
  }
  return <section aria-label="调研报告交付" className="jr-panel">
    <h3>调研报告 · {runId}</h3>
    {error && <p role="alert">交付状态不可用 · {error}</p>}
    <button disabled={busy} onClick={()=>{warn('');reload(x=>x+1)}}>刷新状态</button>
    {data && <>
      <p role="status"><strong>{data.state==='complete'?'格式完整':'草稿 · 部分完成'}</strong> · {data.status} {reasons[data.reason]}
        {data.missing.length>0 && ' · 未展开：'+data.missing.join('、')}</p>
      <p>仅检查最终回复格式，原报告和引文核验状态不变。</p>
      {data.canContinue && <><label><input type="checkbox" checked={consent} onChange={e=>agree(e.target.checked)}/>
        同意向当前模型发送原线程上下文（可能含案件材料），可能产生费用。禁用工具，不写入文书。</label>
        <button disabled={busy||!consent} onClick={()=>act('continue')}>继续一次</button></>}
      {data.continuedOnce && <span> 已申请续写一次 {data.startStatus!=='started' && '· 启动未确认，请核查原线程'}</span>}
      {data.busy && <button disabled={busy} onClick={()=>act('stop')}>停止续写</button>}
      {data.continuation && <details open><summary>续写正文 · 待复核</summary><pre style={{whiteSpace:'pre-wrap'}}>{data.continuation}</pre></details>}
      <p>{data.offline && '离线或状态不可用 · 未发外部请求。'}{providers[data.provider]}</p>
      {data.references.map((ref,i)=><details key={i}><summary>候选 · {labels[ref.status]} · {ref.title}</summary>
        <p style={{overflowWrap:'anywhere'}}>{ref.url}</p><p>检索摘要 · {ref.snippet}</p>
        {ref.readExcerpt && <blockquote>同轮网页节选（待核） · {ref.readExcerpt}</blockquote>}
      </details>)}
    </>}
  </section>
}
