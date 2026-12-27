/** #128 clean-room timeline geometry, capacity handshake and source fidelity. */
const DAY = 86400000
const fail = message => { throw Object.assign(new Error(message), { vizStatus: 400 }) }
const text = (value, limit, label, required = false) => {
  const result = typeof value === 'string' ? value.trim() : ''
  if (required && !result || [...result].length > limit) fail(`${label}须为${required ? '非空' : ''}文本，最多${limit}字`)
  return result
}
const day = value => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) fail('日期须为真实 YYYY-MM-DD')
  const [y, m, d] = value.split('-').map(Number), stamp = Date.UTC(y, m - 1, d), date = new Date(stamp)
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) fail('日期不是真实日历日')
  return stamp / DAY
}
const dateOf = value => new Date(value * DAY).toISOString().split('T')[0]
const widthOf = (value, size) => [...value].reduce((sum, char) => sum + size * (/[^\x00-\x7f]/.test(char) ? 1 : .62), 0)
const subsequence = (short, original) => {
  let index = 0; const chars = [...short]
  for (const char of original) if (chars[index] === char) index++
  return index === chars.length
}
function wrap(value, width, size) {
  const lines = []; let line = ''
  for (const char of value) {
    if (char === '\n' || line && widthOf(line + char, size) > width) { lines.push(line); line = '' }
    if (char !== '\n') line += char
  }
  if (line) lines.push(line)
  return lines
}

const choice=(v,values,label)=>{
  if(!values.includes(v))fail(label+'无效')
  return v
}
export function normalizeTimelineInput(args) {
  const planning = args?.action === 'plan', strict = args?.protocol === 'capacity-v1'
  if (args?.action !== undefined && !['plan', 'render'].includes(args.action)) fail('action须为plan或render')
  if (args?.protocol !== undefined && !strict) fail('未知时间线协议')
  const sources = args?.sources ?? []
  if (!Array.isArray(sources) || sources.length > 400) fail('sources须为不超过400项的来源数组')
  const sourceMap = new Map()
  const normalizedSources = sources.map(source => {
    const sid = text(source?.sid, 40, '来源编号', true)
    if (sourceMap.has(sid)) fail('来源编号重复')
    const item = { sid, document: text(source.document, 240, '来源材料', true), locator: text(source.locator, 160, '来源位置', true),
      quote: text(source.quote, 8000, '原文', true), medium: source.medium || 'text' }
    if (!['text', 'image'].includes(item.medium)) fail('来源介质须为text或image')
    if(args.projection||source.screening||source.sourceVersion||source.pageSpan||source.sourceFactType||source.analysisSource)
      Object.assign(item,{screening:choice(source.screening??'pending',['cleared','pending','confidential'],'筛查姿态'),
        sourceVersion:text(source.sourceVersion,80,'原件版本'),pageSpan:text(source.pageSpan,160,'原件页段'),
        sourceFactType:choice(source.sourceFactType??'document',['document','testimony','statement','internal','unread'],'来源事实类型'),
        analysisSource:text(source.analysisSource,300,'分析依据')})
    sourceMap.set(sid, item); return item
  })
  const lanes = args?.lanes ?? [{ id: 'material', label: '材料事项', confirmed: true }]
  if (!Array.isArray(lanes) || !lanes.length || lanes.length > 2) fail('泳道须为1至2项，横带由几何自动排布')
  const laneIds = new Set()
  const normalizedLanes = lanes.map(lane => {
    const id = text(lane?.id, 40, '泳道编号', true)
    if (laneIds.has(id) || lane.confirmed !== true) fail('泳道身份须明确确认且编号唯一')
    laneIds.add(id); return { id, label: text(lane.label, 20, '已确认的泳道身份', true) }
  })
  const ids = new Set()
  const item = (row, index, prefix) => {
    const id = text(row?.id || `${prefix}${index + 1}`, 40, '事项编号', true)
    if (ids.has(id)) fail('事项编号重复'); ids.add(id)
    const title = text(row?.title, 60, '事项文字', !planning), note = text(row?.note, 200, '事项附注')
    const refs = row?.src_sids ?? []
    if (!Array.isArray(refs) || refs.length > 8 || refs.some(sid => !sourceMap.has(sid)) || new Set(refs).size !== refs.length) fail('事项来源编号无效')
    if (strict && !planning && !refs.length) fail('容量协议的每项交付文字必须指向原文')
    if (refs.length && !planning) {
      const quote = refs.map(sid => sourceMap.get(sid).quote).join('')
      if (!subsequence(title, quote) || !subsequence(note, quote)) fail(`事项${id}的文字不是对应原文的子序列`)
    }
    const lane = row?.lane || normalizedLanes[0].id
    if (!laneIds.has(lane)) fail('事项引用未知泳道')
    const state = row?.factualState || 'unreviewed'
    if (!['occurred', 'alleged', 'planned', 'unreviewed'].includes(state)) fail('事项事实状态无效')
    if (strict && !planning && !args.projection && state !== 'occurred') fail('主时间轴只接收已确认发生的事实；请先核对事项状态')
    return { id, title, note, lane, src_sids: refs, factualState: state,
      ...(args.projection||row.eventKey||row.analysisSource?{eventKey:text(row.eventKey,80,'同事件号'),analysisSource:text(row.analysisSource,300,'分析依据'),
        plaintiff:text(row.plaintiff,140,'原告重要性'),defendant:text(row.defendant,140,'被告重要性')}: {}) }
  }
  if (!Array.isArray(args?.events ?? []) || !Array.isArray(args?.spans ?? [])) fail('events与spans须为数组')
  const events = (args.events ?? []).map((row, index) => ({ ...item(row, index, 'e'),
    date: row?.date ? (day(row.date), row.date) : strict ? '' : fail('events.date须为真实日历日') }))
  const spans = (args.spans ?? []).map((row, index) => {
    if (!['inclusive', 'exclusive'].includes(row?.endConvention)) fail('期间必须明示inclusive（含末日）或exclusive（不含末日）')
    const start = day(row.start), end = day(row.end)
    if (end < start) fail('期间结束不能早于开始')
    return { ...item(row, index, 'p'), start: row.start, end: row.end, endConvention: row.endConvention }
  })
  if (!events.length && !spans.length || events.length + spans.length > 100) fail('时间线须有1至100个事项')
  if (spans.length && events.some(event => !event.date)) fail('期间图中的时点必须有精确日期')
  const input={title:text(args?.title,80,'图题')||'时间线',events,spans,sources:normalizedSources,lanes:normalizedLanes,strict}
  if(!args.projection)return input
  const mode=choice(args.projection,['working','SoF','witness'],'投影')
  const perspective=choice(args.perspective??'plaintiff',['plaintiff','defendant'],'立场')
  const include=args.includeScreened??[]
  if(!Array.isArray(include)||include.some(id=>!ids.has(id)))fail('纳入范围不属于本时间轴')
  const candidates=new Map(),dates=new Map()
  for(const row of [...events,...spans]){
    const key=row.eventKey||row.id
    const dateKey=JSON.stringify([row.date,row.start,row.end,row.endConvention])
    if(!dates.has(key))dates.set(key,new Set())
    dates.get(key).add(dateKey)
    const id=JSON.stringify([key,dateKey,row.lane])
    const prior=candidates.get(id)
    if(!prior)candidates.set(id,{...row,memberIds:[row.id],importance:row[perspective],notes:[row.note]})
    else{
      prior.memberIds.push(row.id)
      prior.notes.push(row.note)
      prior.src_sids=[...new Set([...prior.src_sids,...row.src_sids])]
      if(prior.factualState!==row.factualState)prior.factualState='unreviewed'
    }
  }
  const kept=[],excluded=[],overrides=[]
  for(const row of candidates.values()){
    const sources=row.src_sids.map(s=>sourceMap.get(s))
    const screened=sources.some(s=>s.screening!=='cleared')
    const conflict=dates.get(row.eventKey||row.id).size>1
    let reason=''
    if(sources.some(s=>s.sourceFactType==='internal'))reason='internal'
    else if(sources.some(s=>s.sourceFactType==='unread'))reason='unread'
    else if(conflict)reason='conflicting_dates'
    else if(!sources.length||row.factualState!=='occurred')reason='unconfirmed'
    else if(mode!=='working'&&screened){
      if(row.memberIds.every(id=>include.includes(id)))overrides.push(...row.memberIds)
      else reason='screening'
    }
    if(reason)excluded.push({id:row.id,memberIds:row.memberIds,reason,sourceIds:row.src_sids,date:row.date||row.start})
    else kept.push(row)
  }
  const used=new Set(kept.flatMap(r=>r.src_sids))
  const projection={mode,perspective,overrides,excluded,total:candidates.size,included:kept.length,
    excludedScreening:excluded.filter(e=>e.reason==='screening').length,sourceTotal:normalizedSources.length,
    unread:normalizedSources.filter(s=>s.sourceFactType==='unread').map(s=>s.sid),
    includedRows:kept.map(({id,memberIds,importance,src_sids,analysisSource})=>({id,memberIds,importance,src_sids,analysisSource}))}
  if(!kept.length&&!planning)fail('本投影无可交付事项，请先核对筛查、来源、日期和事实状态')
  return {...input,events:kept.filter(row=>!row.start),spans:kept.filter(row=>row.start),
    sources:normalizedSources.filter(s=>used.has(s.sid)),projection}
}

/** One master scene; every editable writer consumes these very primitives. */
export function layoutTimelineScene(input) {
  const events = input.events.map((row, index) => ({ ...row, index }))
  const spans = input.spans || [], lanes = input.lanes || [{ id: 'material', label: '材料事项' }]
  const mode = spans.length ? 'periods' : events.every(event => event.date) ? 'dated' : 'numbered'
  if (mode !== 'numbered') events.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : input.strict ? a.index - b.index : a.title < b.title ? -1 : a.title > b.title ? 1 : a.index - b.index)
  const rows = [...spans, ...events], width = 1060, left = 164, right = 1016, cardW = 220
  const values = [...events.filter(row => row.date).map(row => day(row.date)), ...spans.flatMap(row => [day(row.start), day(row.end) + (row.endConvention === 'inclusive' ? 1 : 0)])]
  const minimum = values.length ? Math.min(...values) : 0, maximum = values.length ? Math.max(...values) : 1
  const position = value => left + (value - minimum) / Math.max(1, maximum - minimum) * (right - left)
  const scene = [], nodes = [], capacities = [], trace = []
  const line = (x, y, x2, y2, dash = false) => scene.push({ tag: 'line', x1: x, y1: y, x2, y2, stroke: '#A1A1AA', strokeWidth: 1, ...(dash ? { dash: true } : {}) })
  const label = (x, y, value, size = 14, weight = 400, anchor = 'start') => scene.push({ tag: 'text', x, y, text: value, fontSize: size, fill: '#27272A', weight, anchor })
  label(width / 2, 40, input.title, 22, 600, 'middle')
  label(24, 66, mode === 'numbered' ? '编号仅表示输入先后，日期不完整' : mode === 'periods' ? '横向距离与期间长度按输入日期比例计算' : '横向距离按输入日期比例计算', 12)
  label(24, 86, '图形与文字须对照来源复核；不自动判定法律期间或证明事实真伪。', 12)
  if (mode !== 'numbered') {
    line(left, 114, right, 114)
    for (let i = 0; i <= 4; i++) {
      const value = Math.round(minimum + (maximum - minimum) * i / 4), x = position(value)
      if (i && value === Math.round(minimum + (maximum - minimum) * (i - 1) / 4)) continue
      line(x, 110, x, 120); label(x, 103, dateOf(value), 11, 400, i === 0 ? 'start' : i === 4 ? 'end' : 'middle')
    }
  }
  let laneY = 148
  for (const lane of lanes) {
    const entries = rows.filter(row => (row.lane || lanes[0].id) === lane.id), occupied = []
    const periodRows = entries.filter(row => row.start !== undefined).length
    const rowHeight = input.strict ? 220 : Math.max(220, ...entries.map(row => 90 + wrap(row.title || '', cardW - 24, 15).length * 22 + wrap(row.note || '', cardW - 24, 13).length * 19))
    for (const [index, value] of wrap(lane.label, 120, 14).entries()) label(24, laneY + 20 + index * 20, value, 14, 600)
    let laneBottom = laneY + 80
    for (let index = 0; index < entries.length; index++) {
      const row = entries[index], span = row.start !== undefined
      const titleLines = wrap(row.title || '', cardW - 24, 15), bodyLines = wrap(row.note || '', cardW - 24, 13)
      const titleCapacity = 26, noteCapacity = 56
      if (input.strict && ([...row.title].length > titleCapacity || [...row.note].length > noteCapacity)) fail(`事项${row.id}超过本轮容量：标题${titleCapacity}字、正文${noteCapacity}字；请按原文删减或拆项`)
      const h = rowHeight
      const ordinal = index + 1, pointX = mode === 'numbered' ? left + (index % 3) * (right - left - cardW) / 2 : position(day(span ? row.start : row.date))
      const x = span || mode === 'numbered' ? pointX : Math.max(left, Math.min(right - cardW, pointX - cardW / 2))
      let band = mode === 'numbered' ? Math.floor(index / 3) : periodRows
      if (span) band = index
      else if (mode !== 'numbered') while (occupied[band]?.some(box => x < box.end + 16 && x + cardW + 16 > box.start)) band++
      const y = laneY + band * (h + 22)
      ;(occupied[band] ??= []).push({ start: x, end: x + cardW })
      const date = span ? `${row.start}—${row.end}` : row.date || `第${ordinal}项 · 日期未明`
      if (span) {
        const endDay = day(row.end) + (row.endConvention === 'inclusive' ? 1 : 0), endX = position(endDay), length = endDay - day(row.start)
        label(left, y + 16, `#${ordinal} · ${date} · ${length}日（${row.endConvention === 'inclusive' ? '含末日' : '不含末日'}）`, 12)
        scene.push({ tag: 'rect', x, y: y + 30, width: Math.max(1, endX - x), height: 22, fill: '#52525B', stroke: '#27272A' })
        const captionX = endX + 8 + widthOf(row.title, 15) <= right ? endX + 8 : left
        for (const [k, value] of titleLines.entries()) label(captionX, (captionX === left ? y + 76 : y + 47) + k * 22, value, 15, 600)
        for (const [k, value] of bodyLines.entries()) label(left, y + 80 + titleLines.length * 22 + k * 19, value, 13)
      } else {
        if (mode !== 'numbered') line(pointX, 121, pointX, y + 30, true)
        scene.push({ tag: 'rect', x, y, width: cardW, height: h, fill: '#FFFFFF', stroke: '#D4D4D8' })
        label(x + 12, y + 23, `#${ordinal} · ${date}`, 12, 600)
        for (const [k, value] of titleLines.entries()) label(x + 12, y + 49 + k * 22, value, 15, 600)
        for (const [k, value] of bodyLines.entries()) label(x + 12, y + 54 + titleLines.length * 22 + k * 19, value, 13)
        if (mode !== 'numbered') scene.push({ tag: 'circle', cx: pointX, cy: 114, r: 4, fill: '#27272A', stroke: '#27272A' })
      }
      const node = { ...row, x, y, w: cardW, h, date, title: row.title, note: row.note, band, index: row.index ?? index }
      nodes.push(node); laneBottom = Math.max(laneBottom, y + h + 24)
      capacities.push({ id: row.id, titleMaximum: titleCapacity, titleTarget: titleCapacity, noteMaximum: noteCapacity, noteTarget: noteCapacity,
        geometry: { x, y, width: cardW, height: h }, rule: '最多三行标题、四行正文；允许少写，不为凑容量增加事实' })
      for (const sid of row.src_sids || []) {
        const source = input.sources.find(item => item.sid === sid)
        trace.push({ id: row.id, text: [row.title, row.note].filter(Boolean).join('；'), document: source.document, locator: source.locator,
          quote: source.quote, medium: source.medium, ...(input.projection?{sourceVersion:source.sourceVersion,pageSpan:source.pageSpan,analysisSource:row.analysisSource||source.analysisSource,screening:source.screening,sourceFactType:source.sourceFactType}: {}) })
      }
    }
    laneY = laneBottom + 20
  }
  const warnings = []
  if (nodes.some(row => row.factualState !== 'occurred')) warnings.push('存在未经逐项确认的输入，不能把图当作已认证事实')
  if (nodes.some(row => !(row.src_sids || []).length)) warnings.push('部分事项没有来源索引')
  if (trace.some(row => row.medium === 'image')) warnings.push('含读图转写事项，须人工对照原图逐字复核')
  for (const warning of warnings) { label(24, laneY + 16, warning, 12); laneY += 22 }
  return { kind: 'timeline', mode, title: input.title, width, height: laneY + 24, titleFontSize: 22, nodes, scene,
    counts: { events: events.length, periods: spans.length, lanes: lanes.length }, capacities, trace, warnings }
}

export function timelinePlan(input) {
  const layout = layoutTimelineScene({ ...input, strict: true, events: input.events.map(row => ({ ...row, title: '', note: '' })), spans: input.spans.map(row => ({ ...row, title: '', note: '' })) })
  return { diagram: 'timeline', title: layout.title, mode: layout.mode, width: layout.width, height: layout.height,
    capacities: layout.capacities, sourceRules: '交付标题和附注必须是其src_sids所指原文的子序列；只允许已确认发生的事实进入主轴',
    limits: { items: 100, lanes: 2 }, warnings: layout.warnings }
}
