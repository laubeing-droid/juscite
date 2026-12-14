import React,{useState} from 'react'

const series={labels:['一月','二月','三月'],series:[{name:'甲',values:[2,3,4]},{name:'乙',values:[4,1,3]}]}
const limits={...series,max:[5,5,5]}
const forms={
  stack:['堆叠条',series],lines:['多系列折线',series],stepcurve:['分段曲线',{points:[[1,2],[2,3],[3,1]]}],
  breakpoint:['节点前后',{...series,at:'二月'}],calendar:['日历热力',{days:[['2025-01-02',2],['2025-01-03',3]]}],
  scatter:['散点',{points:[[1,2],[2,3]],x:'时点',y:'数量'}],treemap:['矩形树图',{labels:['甲','乙'],values:[1,2]}],
  radar:['雷达',limits],parallel:['平行坐标',limits],gauge:['进度环',{name:'已核',max:10,value:5}],
  yearring:['年度回顾环',{year:2025,values:[1,2,3,4,2,3,1,3,5,4,2,2]}]
}
const example=k=>JSON.stringify({title:'合成示例 · '+forms[k][0],source:'合成材料',unit:'件',...forms[k][1]},null,2)
export function SceneLibrary({api,threadId}){
  const [query,Q]=useState({words:'',ready:false}),[busy,B]=useState(false),[answer,A]=useState(null),[error,E]=useState('')
  const [family,F]=useState('stack'),[data,D]=useState(example('stack')),[svg,S]=useState('')
  const call=(action,args={})=>api('charts',{threadId,action,...args})
  async function run(fn){B(true);E('');try{await fn()}catch(e){E(e.message)}finally{B(false)}}
  const search=(q=query)=>run(async()=>A(await call('library',q)))
  const choose=k=>{F(k);D(example(k));S('')}
  const url=svg&&'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg)
  return <details className="jv-page"><summary>场景库 · 检索与本机绘图</summary>
    {!threadId?<p>请先打开工作区会话</p>:<>
      <p>首次检索可留空加载领域、意图、场合与画法。最多显示五项；原场景状态按原库保留。</p>
      <fieldset disabled={busy}><legend>检索条件</legend>
        <input aria-label="场景关键词" placeholder="例如 加班、破产" value={query.words} onChange={e=>Q({...query,words:e.target.value})}/>
        {Object.entries({area:'领域',intent:'意图',scene:'场合',form:'画法'}).map(([k,label])=><label key={k}>{label}
          <select value={query[k]||''} onChange={e=>Q({...query,[k]:e.target.value})}><option value="">全部</option>
            {Object.entries(answer?.filters[k+'s']||{}).map(([id,v])=><option key={id} value={id}>{String(v)}</option>)}
          </select></label>)}
        <label><input type="checkbox" checked={query.ready} onChange={e=>Q({...query,ready:e.target.checked})}/>仅原库 ready</label>
        <button onClick={()=>search()}>检索场景</button>
      </fieldset>
      {busy&&<button onClick={()=>call('cancel').catch(e=>E(e.message))}>停止检索</button>}
      {error&&<p role="alert">{error}</p>}
      {answer&&!answer.results.length&&<p>没有匹配场景</p>}
      {answer?.results.map(r=><article key={r.id}>
        <h4>{r.id} · {r.name} · {r.status} / {r.engine} · {r.form}</h4>
        <p>{r.question}　{r.example}</p>
        <details><summary>原限制与出处 · {r.source}</summary><blockquote>{r.guard||'原条目无额外说明'}</blockquote>{r.original}</details>
        {r.disposition&&<section>
          <p>可考虑 {r.disposition.default_shape}（{r.disposition.ready_engine}） · {r.disposition.incomplete_format}</p>
          <p>{r.disposition.scale_notes}。{r.disposition.disclosure}。{r.disposition.acceptance}</p>
          {Object.hasOwn(forms,r.form)&&<button onClick={()=>choose(r.form)}>载入此画法的合成示例</button>}
          <strong>最近替代 · 同领域同意图</strong>
          {!r.alternatives.length&&<p>没有匹配的可用场景</p>}
          {r.alternatives.map(a=><p key={a.alternative_id}><button disabled={busy} onClick={()=>search({id:a.alternative_id})}>{a.alternative_id} {a.name}</button> {a.form} · recipes.txt:{a.source_line} {a.guard}</p>)}
        </section>}
        <details><summary>查看场景 JSON</summary><pre style={{whiteSpace:'pre-wrap'}}>{JSON.stringify(r,null,2)}</pre></details>
      </article>)}
      <h4>本机 SVG · 复核草稿</h4>
      <p>切换画法会替换下方内容。示例只演示输入格式，请自行核对材料、单位和分母。</p>
      <select aria-label="本机画法" value={family} onChange={e=>choose(e.target.value)}>{Object.entries(forms).map(([k,v])=><option value={k} key={k}>{v[0]}</option>)}</select>
      <textarea aria-label="绘图数据" rows={10} style={{width:'100%'}} value={data} onChange={e=>{D(e.target.value);S('')}}/>
      <button disabled={busy} onClick={()=>run(async()=>S((await call('extra',{family,typedData:JSON.parse(data)})).svg))}>本机生成 SVG</button>
      {url&&<div><img style={{maxWidth:'100%'}} alt="本机绘图草稿" src={url}/><a href={url} download={family+'.svg'}>下载草稿 SVG</a></div>}
    </>}
  </details>
}
