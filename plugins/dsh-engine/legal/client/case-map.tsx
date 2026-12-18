import React, { useEffect, useState } from 'react'

const labels = { unverified: '待核', foreign: '境外法 · 仅供比较研究', verified: '已核案号' }
const relationships = { supporting: '有利', adverse: '不利', distinguished: '可区分', neutral: '中性' }
const scopes = { detail: '详情已取得', summary: '仅摘要', unavailable: '正文不可用' }
const unknown = '未知'
const itemKey = item => JSON.stringify([item.sourceId, item.itemId])

export function CaseMapHub({ lawApi }) {
  const [data, setData] = useState(null)
  const [region, setRegion] = useState('')
  const [topic, setTopic] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    lawApi.caseMapList({ region, topic }).then(value => { if (active) setData(value) },
      failure => { if (active) setError(failure.message) })
    return () => { active = false }
  }, [lawApi, region, topic])
  async function refresh() {
    setBusy(true)
    setError('')
    try {
      await lawApi.caseMapRefresh()
      setData(await lawApi.caseMapList({ region, topic }))
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }
  return <main className="juscite-law-library">
    <h2>案例地图</h2>
    <CaseMapPanel lawApi={lawApi}/>
    <h3>已配置的动态来源</h3>
    <label>法域 <select disabled={busy} value={region} onChange={event => { setRegion(event.target.value); setTopic('') }}>
      <option value="">全部</option><option value="CN">中国</option><option value="US">美国</option><option value="Europe">欧洲</option>
    </select></label>{' '}
    <label>主题 <select disabled={busy} value={topic} onChange={event => setTopic(event.target.value)}>
      <option value="">全部</option>{data?.topics.map(name => <option key={name}>{name}</option>)}
    </select></label>{' '}
    <button disabled={busy} onClick={refresh}>{busy ? '正在刷新…' : '刷新来源'}</button>
    {error && <p role="alert">{error}</p>}
    {data?.sources.length > 0 && <ul aria-label="来源刷新状态">{data.sources.map(source => <li key={source.sourceId}>
      {source.sourceId} · 最近成功 {source.updatedAt ? new Date(source.updatedAt).toLocaleString() : unknown}
      {source.error && <span role="status"> · {source.error.code} · {source.error.message}</span>}
    </li>)}</ul>}
    {data && <CaseMapExplorer groups={data.groups} openSource={lawApi.openSource}/>}
  </main>
}

export function CaseMapExplorer({ groups, openSource }) {
  return <div>{Object.entries(groups).map(([group, items]) => <section key={group}>
    <h3>{labels[group]}（{items.length}）</h3>
    <ul>{items.map(item => <li key={itemKey(item)}>
      <strong>{item.title}</strong>{' · '}{item.region}{' · '}{item.topic}
      <p>案号 {item.caseNumber ?? unknown} · 法院 {item.court ?? unknown} · 裁判日期 {item.judgmentDate ?? unknown}</p>
      <p>{item.sourceId} · {scopes[item.evidenceScope]} · 来源版本 {item.version}{' '}
        {item.url && <button onClick={() => openSource(item)}>打开来源</button>}</p>
      {item.excerpt && <p>{item.excerpt}</p>}
    </li>)}</ul>
  </section>)}</div>
}

const emptyFact = () => ({ document: '', revision: '', page: 1 })
const factors = fields => Object.values(fields).flat().join('；') || '—'
function ComparisonRow({ row, disabled, save, openSource }) {
  const [relation, setRelation] = useState(row.manualRelation ?? '')
  const [reason, setReason] = useState(row.manualReason)
  return <tr>
    <th scope="row">{row.title}{row.url && <button onClick={() => openSource(row)}>来源</button>}</th>
    <td>{row.caseNumber ?? unknown}<br/>{row.court ?? unknown}<br/>{row.judgmentDate ?? unknown}</td>
    <td>{labels[row.verification]}<br/>{scopes[row.evidenceScope]}<br/>{row.sourceId} · v{row.sourceVersion}</td>
    <td>{factors(row.model.similarity)}</td><td>{factors(row.model.difference)}</td><td>{factors(row.model.risk)}</td>
    <td>{relationships[row.model.legal_value]}</td>
    <td><select aria-label={row.title + ' 人工判断'} value={relation} onChange={event => setRelation(event.target.value)}>
      <option value="">未确定</option>{Object.entries(relationships).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select>
      <textarea aria-label={row.title + ' 人工理由'} value={reason} onChange={event => setReason(event.target.value)}/>
      <button disabled={disabled} onClick={() => save(row, relation || null, reason)}>保存人工判断</button>
    </td>
  </tr>
}

export function CaseComparisonRegion({ lawApi }) {
  const [items, setItems] = useState([])
  const [selected, setSelected] = useState([])
  const [facts, setFacts] = useState([emptyFact()])
  const [caseId, setCaseId] = useState('')
  const [model, setModel] = useState('')
  const [approved, setApproved] = useState(false)
  const [matrixId, setMatrixId] = useState('')
  const [matrix, setMatrix] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    lawApi.caseMapList().then(data => { if (active) setItems(Object.values(data.groups).flat()) },
      failure => { if (active) setError(failure.message) })
    return () => { active = false }
  }, [lawApi])
  async function run(action) {
    setBusy(true)
    setError('')
    try { await action() } catch (failure) { setError(failure.message) } finally { setBusy(false) }
  }
  function load(value) {
    setMatrix(value)
    setMatrixId(value.id)
    setCaseId(value.caseId)
    setModel(value.model)
    setSelected(value.rows.map(itemKey))
    setFacts(value.factRefs)
    setApproved(false)
  }
  function generate(event) {
    event.preventDefault()
    run(async () => load(await lawApi.caseComparisonRun({
      caseId, model, factRefs: facts, outboundApproved: approved,
      caseIds: selected.map(key => {
        const [sourceId, itemId] = JSON.parse(key)
        return { sourceId, itemId }
      }),
      ...(matrix ? { matrixId: matrix.id, version: matrix.version } : {}),
    })))
  }
  const editFact = (index, key, value) => {
    setApproved(false)
    setFacts(current => current.map((fact, position) => position === index ? { ...fact, [key]: value } : fact))
  }
  function save(row, relation, reason) {
    run(async () => setMatrix(await lawApi.caseComparisonEdit({
      id: matrix.id, version: matrix.version, itemId: row.itemId, sourceId: row.sourceId, relation, reason,
    })))
  }
  async function exportDoc() {
    const file = await lawApi.caseComparisonExport({ id: matrix.id, version: matrix.version })
    const bytes = Uint8Array.from(atob(file.contentBase64), char => char.charCodeAt(0))
    const url = URL.createObjectURL(new Blob([bytes], { type: file.mime }))
    const link = document.createElement('a')
    link.href = url
    link.download = '案例比较矩阵-v' + file.version + '.docx'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 0)
  }
  return <main className="juscite-law-library">
    <h2>案例比较矩阵</h2>
    <p><label>已存矩阵 ID <input value={matrixId} onChange={event => setMatrixId(event.target.value)}/></label>{' '}
      <button disabled={busy || !matrixId.trim()} onClick={() => run(async () => load(await lawApi.caseComparisonGet({ id: matrixId })))}>打开矩阵</button>{' '}
      {matrix && <button disabled={busy} onClick={() => { setMatrix(null); setMatrixId(''); setApproved(false) }}>新建矩阵</button>}</p>
    <form onSubmit={generate}>
      <fieldset disabled={busy}>
        <legend>选择比较范围</legend>
        <label>案卷 ID <input required disabled={Boolean(matrix)} value={caseId} onChange={event => { setCaseId(event.target.value); setApproved(false) }}/></label>{' '}
        <label>模型 ID <input required value={model} onChange={event => { setModel(event.target.value); setApproved(false) }}/></label>
        <fieldset><legend>案例（最多 12 个）</legend>
          {items.map(item => <label key={itemKey(item)} style={{ display: 'block' }}>
            <input type="checkbox" disabled={selected.length >= 12 && !selected.includes(itemKey(item))}
              checked={selected.includes(itemKey(item))} onChange={event => {
                const key = itemKey(item)
                setSelected(current => event.target.checked ? [...current, key] : current.filter(value => value !== key))
                setApproved(false)
              }}/>
            {item.title} · {item.sourceId} · {labels[item.verification]}
          </label>)}
        </fieldset>
        <fieldset><legend>本案材料页引用</legend>
          {facts.map((fact, index) => <div key={index}>
            <label>材料 ID <input required value={fact.document} onChange={event => editFact(index, 'document', event.target.value)}/></label>{' '}
            <label>版本 <input required value={fact.revision} onChange={event => editFact(index, 'revision', event.target.value)}/></label>{' '}
            <label>页号 <input type="number" min={1} required value={fact.page} onChange={event => editFact(index, 'page', Number(event.target.value))}/></label>{' '}
            {facts.length > 1 && <button type="button" onClick={() => { setFacts(facts.filter((_, row) => row !== index)); setApproved(false) }}>移除</button>}
          </div>)}
          <button type="button" disabled={facts.length >= 12} onClick={() => { setFacts([...facts, emptyFact()]); setApproved(false) }}>添加材料页</button>
        </fieldset>
        <label><input type="checkbox" checked={approved} onChange={event => setApproved(event.target.checked)}/> 确认将所选案例与材料页摘录发送给所选模型，内容须通过隐私审查</label>{' '}
        <button disabled={!approved || !selected.length}>{matrix ? '重新生成' : '生成矩阵'}</button>
      </fieldset>
    </form>
    {error && <p role="alert">{error}</p>}
    {matrix && <section>
      <h3>已存矩阵 · 版本 {matrix.version}</h3>
      {matrix.status === 'matrix_stale' && <p role="status">来源已变更，须重新核对。当前展示历史结果及人工判断。</p>}
      <p>{matrix.disclaimer}</p>
      <button disabled={busy} onClick={() => run(exportDoc)}>导出版本 {matrix.version}（DOCX）</button>
      <div style={{ overflowX: 'auto' }}><table>
        <thead><tr>{['案例', '案号 / 法院 / 日期', '来源', '相似点', '区别', '适用限制', '模型判断', '人工判断与理由'].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{matrix.rows.map(row => <ComparisonRow key={itemKey(row) + ':' + matrix.version} row={row} disabled={busy} save={save} openSource={lawApi.openSource}/>)}</tbody>
      </table></div>
    </section>}
  </main>
}

export function CaseMapPanel({ lawApi }) {
  const [jurisdiction, region] = useState('cn')
  const [theme, filter] = useState('')
  const [year, byYear] = useState('')
  const [data, show] = useState(null)
  const [error, warn] = useState('')
  const [busy, pending] = useState(false)
  const [refresh, reload] = useState(0)
  useEffect(() => {
    let current = true
    show(null)
    warn('')
    lawApi.catalog({jurisdiction, theme}).then(value => { if (current) show(value) },
      e => { if (current) warn(e.message) })
    return () => { current = false }
  }, [jurisdiction, theme, refresh, lawApi])
  async function act(action, id) {
    pending(true)
    warn('')
    try {
      await lawApi.catalogAction(action, id)
      reload(x => x + 1)
    } catch (e) { warn(e.message) }
    finally { pending(false) }
  }
  return <section aria-label="案件地图来源目录">
    <h3>案件地图 · 公开来源目录</h3>
    <p>年份与争议名称仅作检索线索。链接可能是机构首页，连通性不能证明取得裁判正文。本地确认仅针对本行目录信息。</p>
    <label>范围 <select disabled={busy} value={jurisdiction} onChange={e => { show(null); region(e.target.value); filter(''); byYear('') }}>
      <option value="cn">中国</option><option value="intl">境外 · 仅供比较，不作中国法结论</option>
    </select></label>{' '}
    <label>主题 <select disabled={busy} value={theme} onChange={e => filter(e.target.value)}>
      <option value="">全部主题</option>{data?.themes.map(t => <option key={t}>{t}</option>)}
    </select></label>{' '}
    <label>年份 <input type="number" style={{width:'6em'}} value={year} placeholder="全部" onChange={e => byYear(e.target.value)}/></label>{' '}
    <button disabled={busy} onClick={() => reload(x => x + 1)}>重读本机目录</button>
    {error && <p role="alert">{error}</p>}
    <div style={{overflowX:'auto'}}><table style={{textAlign:'left',width:'100%',borderSpacing:'12px'}}>
      <thead><tr>{['来源线索','年份与主题','本机核验','链接状态','操作'].map(v => <th key={v}>{v}</th>)}</tr></thead>
      <tbody>{data?.items.filter(row => {
        if (!year) return true
        const [from, to = from] = row.timeRange.split('–').map(Number)
        return from <= Number(year) && Number(year) <= to
      }).map(row => <tr key={row.id}>
        <td>{row.region} · {row.title}<br/><small style={{overflowWrap:'anywhere'}}>{row.sourceUrl}</small></td>
        <td>{row.timeRange} · {row.themes.join('、')}</td>
        <td>{row.localVerified ? '我已核验目录 · ' + new Date(row.confirmedAt).toLocaleDateString() : '待核'}</td>
        <td style={{opacity:row.linkOk === false ? .65 : 1}}>{row.linkOk == null ? '未检查' : row.linkOk ? '可达' : '失效或无法访问'}
          {row.lastCheckedAt && <small><br/>{new Date(row.lastCheckedAt).toLocaleString()}</small>}</td>
        <td><button disabled={busy} onClick={() => act('check-link', row.id)}>核对链接（联网）</button>{' '}
          <button disabled={busy || row.localVerified} onClick={() => act('confirm', row.id)}>我已核验</button></td>
      </tr>)}</tbody>
    </table></div>
  </section>
}
