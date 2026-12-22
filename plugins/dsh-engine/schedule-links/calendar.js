/** Calendar adapters only. Court-notice facts remain in board.js; dependencies stay independent. */
import { randomUUID } from 'node:crypto'
import { BoardApiError, createScheduleBoardService, bumpCalendarVersion } from './board.js'
import { fetchCalendarEvents } from './feishu.js'
const fail=(code,message,status=400)=>{throw new BoardApiError(code,message,status)}
const dateOk=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T12:00:00Z'))&&new Date(value+'T12:00:00Z').toISOString().slice(0,10)===value
const addDays=(date,n)=>new Date(Date.parse(date+'T00:00:00Z')+n*86400000).toISOString().slice(0,10)
const cultureRule='年支按子1至亥12，取农历月的绝对数（闰月沿同月数）与农历日；上卦=(年支+月+日)除8取余，下卦再加固定午时7除8取余；乾1兑2离3震4巽5坎6艮7坤8，余0作8；动爻同下卦总数除6取余，余0作6，自下向上变爻。'
const cultureNotice='卦象算法及传统历书宜忌只供民俗文化参考，不预测案件结果，不替代法院通知、法定期限或专业判断。'
export function calendarCulture(date,Solar){
  if(!dateOk(date))fail('validation_error','历法日期无效')
  const [year,month,day]=date.split('-').map(Number),lunar=Solar.fromYmd(year,month,day).getLunar()
  const branch=lunar.getYearZhiIndex()+1,sum=branch+Math.abs(lunar.getMonth())+lunar.getDay(),upper=(sum%8||8)-1,lower=((sum+7)%8||8)-1,moving=(sum+7)%6||6
  const names=['乾','兑','离','震','巽','坎','艮','坤'],bits=[7,3,5,1,6,2,4,0]
  const hex=[['乾','夬','大有','大壮','小畜','需','大畜','泰'],['履','兑','睽','归妹','中孚','节','损','临'],['同人','革','离','丰','家人','既济','贲','明夷'],['无妄','随','噬嗑','震','益','屯','颐','复'],['姤','大过','鼎','恒','巽','井','蛊','升'],['讼','困','未济','解','涣','坎','蒙','师'],['遁','咸','旅','小过','渐','蹇','艮','谦'],['否','萃','晋','豫','观','比','剥','坤']]
  const changed=(bits[lower]|bits[upper]<<3)^(1<<(moving-1)),nextLower=bits.indexOf(changed&7),nextUpper=bits.indexOf(changed>>3)
  return{date,lunar:{year:lunar.getYear(),month:lunar.getMonth(),day:lunar.getDay(),monthText:lunar.getMonthInChinese()+'月',dayText:lunar.getDayInChinese(),yearGanZhi:lunar.getYearInGanZhi(),zodiac:lunar.getYearShengXiao(),dayGanZhi:lunar.getDayInGanZhi()},hexagram:{name:hex[lower][upper],changedName:hex[nextLower][nextUpper],upper:names[upper],lower:names[lower],movingLine:moving},yi:lunar.getDayYi(),ji:lunar.getDayJi(),rule:cultureRule,disclaimer:cultureNotice,source:{name:'lunar-javascript 1.7.8（独立传统历书数据；不是法定节假日源）',url:'https://github.com/6tail/lunar-javascript'}}
}

/* ---- P13-W175（K0377）派生庭期人工覆盖：来源 key／人工日期／删除标记 ----
 * 同 schedule_event 庭期行追加三列（ALTER 逐列迁移，存量行回 NULL/0）：
 *   source_key     覆盖基线（写入时核对过的抽取来源键快照）
 *   manual_date    人工日期（YYYY-MM-DD 或 YYYY-MM-DDTHH:mm）
 *   manual_deleted 人工删除标记（1=律师标记删除）
 * 抽取刷新（原同步链 importIcs/CalDAV pull）只 UPDATE 抽取字段，不列这三列
 * ——人工值不被重抽覆盖；来源键随抽取版本现算，键变后旧覆盖请求被 CAS 具名
 * 拒绝（hearing_override_conflict）零写入。来源键命名对齐 P07-W02/A1169
 * 稳定实体键口径：external:<registeredFromExternalId>:<sourceReview.externalRevision>，
 * 无外部来源的庭期退自身版本键 hearing:<id>:<revision>。 */
export function ensureHearingOverrideColumns(db){
  const columns=new Set(db.prepare('PRAGMA table_info(schedule_event)').all().map(row=>String(row.name)))
  for(const [name,type] of [['source_key','TEXT'],['manual_date','TEXT'],['manual_deleted','INTEGER NOT NULL DEFAULT 0']])if(!columns.has(name))db.exec(`ALTER TABLE schedule_event ADD COLUMN ${name} ${type}`)
}
/** 当前抽取来源键（现算，不落列）：有外部来源的庭期按其登记时的外部行与版本，
 * 否则按自身版本。expectedSourceKey 与此不符即 CAS 冲突。 */
export function hearingRowSourceKey(row){
  const fields=(()=>{try{return JSON.parse(row.hearing_json||'{}')}catch{return {}}})()
  const externalId=typeof fields.registeredFromExternalId==='string'&&fields.registeredFromExternalId?fields.registeredFromExternalId:null
  if(externalId)return `external:${externalId}:${Number(fields.sourceReview?.externalRevision ?? -1)}`
  return `hearing:${row.id}:${Number(row.revision)}`
}
const manualOverrideDateOk=value=>typeof value==='string'&&(dateOk(value)||(/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/.test(value)&&dateOk(value.slice(0,10))))
/** 人工日期 → 行 start 形（YYYY-MM-DD 只换日期保留原时刻；THH:mm 全换）。 */
const manualStartOf=(manualDate,previous)=>/^\d{4}-\d{2}-\d{2}T/.test(manualDate)?manualDate+':00+08:00':manualDate+previous.slice(10)
/** 覆盖一条庭期（CAS）：expectedSourceKey 与当前抽取来源键不符时抛
 * hearing_override_conflict，零写入。manualDate/manualDeleted 至少其一。 */
export function setHearingOverride(db,hearingId,{manualDate='',manualDeleted=false}={},expectedSourceKey){
  const row=db.prepare("SELECT id,revision,hearing_json FROM schedule_event WHERE kind='hearing' AND id=?").get(hearingId)
  if(!row)fail('not_found','庭期不存在，未写入人工覆盖',404)
  const date=typeof manualDate==='string'?manualDate.trim():''
  if(!date&&manualDeleted!==true)fail('validation_error','请填写人工日期，或明确标记删除')
  if(date&&!manualOverrideDateOk(date))fail('validation_error','人工日期须为真实日期（YYYY-MM-DD 或 YYYY-MM-DDTHH:mm）')
  const currentKey=hearingRowSourceKey(row)
  if(currentKey!==expectedSourceKey)fail('hearing_override_conflict','该庭期的抽取来源已更新（来源键不符），本次覆盖未写入；请刷新后按当前来源核对重填',409)
  db.prepare("UPDATE schedule_event SET source_key=?,manual_date=?,manual_deleted=?,revision=revision+1,updated_at=? WHERE kind='hearing' AND id=?")
    .run(expectedSourceKey,date===''?null:date,manualDeleted===true?1:0,Date.now(),hearingId)
  return{ok:true,hearingId,sourceKey:currentKey,manualDate:date===''?null:date,manualDeleted:manualDeleted===true}
}
/** 清除覆盖回抽取源值：三列归 NULL/NULL/0（幂等；行不存在具名 404）。 */
export function clearHearingOverride(db,hearingId){
  const row=db.prepare("SELECT id FROM schedule_event WHERE kind='hearing' AND id=?").get(hearingId)
  if(!row)fail('not_found','庭期不存在，未恢复源值',404)
  db.prepare("UPDATE schedule_event SET source_key=NULL,manual_date=NULL,manual_deleted=0,revision=revision+1,updated_at=? WHERE kind='hearing' AND id=?").run(Date.now(),hearingId)
  return{ok:true,hearingId,restored:true}
}

/* ---- P01-W05（A0470）渠道确认创建日程：同表 kind='event'，外部来源键幂等 ----
 * channel:<sourceChannel>:<pendingId> 记录在该行 source_key（该列现仅庭期覆盖
 * 语义使用，kind='event' 行未占用）。确认超时重试按键命中返回已存在记录
 * （created:false），同确认只落一条真实日程；due/start 无效即拒绝（真实日历
 * round-trip，同 board /events 口径）。行写入复用 createScheduleBoardService
 * （同一创建实现，不复制第二份）；本函数只包幂等与键登记。 */
const isoEventTimeOk=v=>typeof v==='string'&&!Number.isNaN(Date.parse(v))
 &&(!/^\d{4}-\d{2}-\d{2}T/.test(v)||new Date(`${v.slice(0,10)}T00:00:00Z`).toISOString().slice(0,10)===v.slice(0,10))
export function createEvent(db,input){
 const title=typeof input?.title==='string'?input.title.trim():''
 if(!title)fail('validation_error','event needs a non-empty string title')
 const start=typeof input?.start==='string'?input.start.trim():''
 if(!isoEventTimeOk(start))fail('validation_error','event start must be an ISO datetime string')
 const end=input?.end===undefined||input?.end===null?undefined:typeof input.end==='string'?input.end.trim():NaN
 if(end!==undefined&&(typeof end!=='string'||!isoEventTimeOk(end)))fail('validation_error','event end must be an ISO datetime string')
 if(typeof end==='string'&&end<start)fail('validation_error',`event end ${end} < start ${start} (half-open segment convention; negative segment rejected)`)
 const remindLeadMinutes=input?.remindLeadMinutes
 if(remindLeadMinutes!==undefined&&(typeof remindLeadMinutes!=='number'||!Number.isFinite(remindLeadMinutes)||remindLeadMinutes<0||remindLeadMinutes>1440))fail('validation_error','event remindLeadMinutes must be a number in [0, 1440]')
 const channel=typeof input?.sourceChannel==='string'?input.sourceChannel.trim():''
 const pendingId=typeof input?.pendingId==='string'?input.pendingId.trim():''
 if(Boolean(channel)!==Boolean(pendingId))fail('validation_error','外部来源键需要 sourceChannel 与 pendingId 成对提供')
 const transaction=action=>{db.exec('BEGIN IMMEDIATE');try{const value=action();db.exec('COMMIT');return value}catch(error){db.exec('ROLLBACK');throw error}}
 return transaction(()=>{
  if(channel&&pendingId){
   const key=`channel:${channel}:${pendingId}`
   const existing=db.prepare("SELECT id FROM schedule_event WHERE kind='event' AND source_key=?").get(key)
   if(existing){
    const row=db.prepare("SELECT * FROM schedule_event WHERE id=? AND kind='event'").get(existing.id)
    return{ok:true,created:false,event:{id:row.id,title:row.title,start:row.start,end:row.end,remindLeadMinutes:row.remind_lead_minutes}}
   }
   const created=createScheduleBoardService(db).create({title,start,...(typeof end==='string'?{end}:{}) ,...(typeof remindLeadMinutes==='number'?{remindLeadMinutes}:{})})
   db.prepare("UPDATE schedule_event SET source_key=? WHERE id=? AND kind='event'").run(key,created.id)
   return{ok:true,created:true,event:created}
  }
  return{ok:true,created:true,event:createScheduleBoardService(db).create({title,start,...(typeof end==='string'?{end}:{}),...(typeof remindLeadMinutes==='number'?{remindLeadMinutes}:{})})}
 })
}

/**
 * Pure ICS parser extracted from importIcs (G040, P08-W03): zero DB writes.
 * Validates 2MiB / 2000 VEVENT limits, groups by UID, preserves VTIMEZONE/RRULE/exceptions.
 */
export function parseIcsPlan(text, sourceId = 'file-import', ICAL) {
  if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > 2 * 1024 * 1024) {
    fail('calendar_ics_invalid', 'ICS 须为不超过2MiB的UTF-8文本')
  }
  let root
  try {
    root = new ICAL.Component(ICAL.parse(text))
    if (root.name !== 'vcalendar') throw Error()
  } catch {
    fail('calendar_ics_invalid', '文件不是有效的 VCALENDAR；未导入任何记录')
  }
  const components = root.getAllSubcomponents('vevent')
  if (components.length > 2000) fail('calendar_ics_limit', '单次导入最多2000个VEVENT，请分批导入')
  const groups = new Map()
  for (const component of components) {
    const uid = component.getFirstPropertyValue('uid')
    const start = component.getFirstPropertyValue('dtstart')
    if (typeof uid !== 'string' || !uid || !start) fail('calendar_ics_invalid', '每项日程须有 UID 和 DTSTART，未导入任何记录')
    if (!groups.has(uid)) groups.set(uid, [])
    groups.get(uid).push(component)
  }
  const records = []
  for (const [uid, items] of groups) {
    const master = items.find(item => !item.hasProperty('recurrence-id')) || items[0]
    const event = new ICAL.Event(master)
    const calendar = new ICAL.Component(['vcalendar', [], []])
    calendar.updatePropertyWithValue('version', '2.0')
    calendar.updatePropertyWithValue('prodid', '-//Juscite//Calendar//ZH-CN')
    for (const zone of root.getAllSubcomponents('vtimezone')) calendar.addSubcomponent(new ICAL.Component(zone.toJSON()))
    for (const item of items) calendar.addSubcomponent(new ICAL.Component(item.toJSON()))
    const startVal = master.getFirstPropertyValue('dtstart')
    const tzid = master.getFirstProperty('dtstart')?.getParameter('tzid') || (startVal?.isDate ? 'floating' : 'UTC')
    records.push({
      uid,
      sourceId,
      title: event.summary || '未命名外部日程',
      start: event.startDate.toString(),
      allDay: Boolean(startVal?.isDate),
      timeZone: tzid,
      hasRecurrence: master.hasProperty('rrule'),
      exceptionCount: items.filter(it => it.hasProperty('recurrence-id')).length,
      status: event.component.getFirstPropertyValue('status') === 'CANCELLED' ? 'cancelled' : 'queued',
      json: JSON.stringify(calendar.toJSON()),
    })
  }
  return { records, groups }
}

/** RFC5545 library parser. Imported events remain external until an explicit court-notice registration. */export function createCalendarService({db,hearings,ICAL,now=()=>new Date()}){
  const transaction=action=>{db.exec('BEGIN IMMEDIATE');try{const value=action();db.exec('COMMIT');return value}catch(error){db.exec('ROLLBACK');throw error}}
  const componentOf=text=>{try{const value=new ICAL.Component(ICAL.parse(text));if(value.name!=='vcalendar')throw Error();return value}catch{fail('calendar_ics_invalid','文件不是有效的 VCALENDAR；未导入任何记录')}}
  const importIcs=(text,sourceId='file-import',replace=false)=>{
    const {records,groups}=parseIcsPlan(text,sourceId,ICAL)
    return transaction(()=>{
      let created=0,updated=0
      for(const record of records){const old=db.prepare("SELECT id,status,calendar_json FROM schedule_event WHERE kind='external' AND source_id=? AND ical_uid=?").get(sourceId,record.uid),time=now().getTime();if(old){if(old.calendar_json!==record.json||old.status!==record.status){db.prepare("UPDATE schedule_event SET title=?,start=?,status=?,calendar_json=?,updated_at=?,revision=revision+1 WHERE id=? AND kind='external'").run(record.title,record.start,record.status,record.json,time,old.id);bumpCalendarVersion(db,{eventId:old.id,kind:'external',deleted:record.status==='cancelled'});updated++}}else{const newId='ext_'+randomUUID();db.prepare("INSERT INTO schedule_event(id,title,start,remind_lead_minutes,created_at,updated_at,kind,status,source_id,ical_uid,calendar_json) VALUES(?,?,?,0,?,?,'external',?,?,?,?)").run(newId,record.title,record.start,time,time,record.status,sourceId,record.uid,record.json);bumpCalendarVersion(db,{eventId:newId,kind:'external',deleted:false});created++}}
      let removed=0
      if(replace)for(const row of db.prepare("SELECT id,ical_uid FROM schedule_event WHERE kind='external' AND source_id=? AND status!='cancelled'").all(sourceId))if(!groups.has(row.ical_uid)){removed+=Number(db.prepare("UPDATE schedule_event SET status='cancelled',revision=revision+1,updated_at=? WHERE id=?").run(now().getTime(),row.id).changes);bumpCalendarVersion(db,{eventId:row.id,kind:'external',deleted:true})}
      return{ok:true,created,updated,removed,unchanged:records.length-created-updated,note:'已导入外部日程；未自动建立开庭或法定期限，请核对法院通知。'}
    })
  }
  const componentForHearing=hearing=>{
    const component=new ICAL.Component('vevent'),event=new ICAL.Event(component)
    event.uid=hearing.uid;event.summary=hearing.title;event.description=hearing.notes;event.location=[hearing.court,hearing.courtroom].filter(Boolean).join(' · ')
    event.startDate=ICAL.Time.fromJSDate(new Date(hearing.start),true);event.endDate=ICAL.Time.fromJSDate(new Date(Date.parse(hearing.start)+3600000),true)
    component.updatePropertyWithValue('dtstamp',ICAL.Time.fromJSDate(new Date(hearing.updatedAt),true));component.updatePropertyWithValue('sequence',hearing.revision)
    component.updatePropertyWithValue('status',hearing.status==='cancelled'?'CANCELLED':hearing.status==='planned'?'TENTATIVE':'CONFIRMED')
    for(const key of ['type','date','time','status','court','courtroom','chiefJudge','judge','clerk','caseId','caseTitle','caseNo','parties'])component.updatePropertyWithValue('x-juscite-'+key.toLowerCase(),hearing[key]||'')
    return component
  }
  const exportIcs=(ids,cases)=>{
    const calendar=new ICAL.Component(['vcalendar',[],[]]);calendar.updatePropertyWithValue('version','2.0');calendar.updatePropertyWithValue('prodid','-//Juscite//Calendar//ZH-CN');calendar.updatePropertyWithValue('calscale','GREGORIAN')
    const hearingRows=(ids?ids.map(id=>hearings.get(id)).filter(Boolean):db.prepare("SELECT id FROM schedule_event WHERE kind='hearing' ORDER BY start,id").all().map(row=>hearings.get(row.id))).filter(v=>!cases||!v.caseId||Object.hasOwn(cases,v.caseId))
    const used=new Set(hearingRows.map(row=>row.uid)),zones=new Map()
    // P13-W175（K0377）：导出映射读人工覆盖——manual_deleted=1 跳过该条；
    // manual_date 非空用人工日期替换抽取日期（uid/属性不变，SEQUENCE 随 revision 前进）。
    const overrides=new Map(db.prepare("SELECT id,manual_date,manual_deleted FROM schedule_event WHERE kind='hearing' AND (manual_deleted=1 OR manual_date IS NOT NULL)").all().map(row=>[row.id,row]))
    for(const hearing of hearingRows){
      const override=overrides.get(hearing.id)
      if(override?.manual_deleted===1)continue
      calendar.addSubcomponent(componentForHearing(override?.manual_date?{...hearing,start:manualStartOf(override.manual_date,hearing.start)}:hearing))
    }
    if(!ids)for(const row of db.prepare("SELECT ical_uid,calendar_json FROM schedule_event WHERE kind='external' ORDER BY start,id").all()){
      if(used.has(row.ical_uid))continue
      const source=new ICAL.Component(JSON.parse(row.calendar_json))
      for(const zone of source.getAllSubcomponents('vtimezone')){const id=zone.getFirstPropertyValue('tzid'),definition=JSON.stringify(zone.toJSON());if(zones.has(id)&&zones.get(id)!==definition)fail('calendar_timezone_conflict','外部日历含同名不同定义的时区，请分来源导出',409);if(!zones.has(id)){zones.set(id,definition);calendar.addSubcomponent(new ICAL.Component(zone.toJSON()))}}
      for(const child of source.getAllSubcomponents('vevent'))calendar.addSubcomponent(new ICAL.Component(child.toJSON()));used.add(row.ical_uid)
    }
    return calendar.toString()+'\r\n'
  }
  const external=(from,to)=>{
    if(!dateOk(from)||!dateOk(to)||to<from||Date.parse(to)-Date.parse(from)>370*86400000)fail('validation_error','外部日程查询须为不超过371天的真实日期范围')
    const events=[],issues=[]
    for(const row of db.prepare("SELECT * FROM schedule_event WHERE kind='external' AND status!='cancelled'").all()){
      try{
        const root=new ICAL.Component(JSON.parse(row.calendar_json)),components=root.getAllSubcomponents('vevent'),master=components.find(item=>!item.hasProperty('recurrence-id'))||components[0],event=new ICAL.Event(master)
        for(const exception of components.filter(item=>item!==master))event.relateException(new ICAL.Event(exception))
        // Timezone definitions are scoped to this imported calendar; never register global untrusted zones.
        for(const component of components)for(const key of ['dtstart','dtend','recurrence-id']){const property=component.getFirstProperty(key);if(!property)continue;const zone=property.getParameter('tzid');if(zone&&zone!=='UTC'){const definition=root.getAllSubcomponents('vtimezone').find(item=>item.getFirstPropertyValue('tzid')===zone);if(definition)property.getFirstValue().zone=new ICAL.Timezone({component:definition});else if(['Asia/Shanghai','Asia/Taipei','Asia/Hong_Kong'].includes(zone))property.getFirstValue().zone=new ICAL.Timezone({tzid:zone,component:new ICAL.Component(['vtimezone',[['tzid',{},'text',zone]],[['standard',[['dtstart',{},'date-time','1970-01-01T00:00:00'],['tzoffsetfrom',{},'utc-offset','+08:00'],['tzoffsetto',{},'utc-offset','+08:00']],[]]]])});else throw Error('unsupported_zone')}}
        const iterator=event.iterator(),minimum=Date.parse(from+'T00:00:00+08:00'),maximum=Date.parse(addDays(to,1)+'T00:00:00+08:00')
        let count=0,next
        while((next=iterator.next())){if(++count>100000){issues.push({id:row.id,reason:'recurrence_expansion_limit'});break}const details=event.getOccurrenceDetails(next),start=details.startDate;let date,time,instant
          if(start.isDate||start.zone.tzid==='floating'){date=start.toString().slice(0,10);time=start.isDate?'':start.toString().slice(11,16);instant=Date.parse(date+'T'+(time||'00:00')+':00+08:00')}
          else{instant=start.toJSDate().getTime();const local=new Date(instant+8*3600000).toISOString();date=local.slice(0,10);time=local.slice(11,16)}
          if(instant>=maximum)break;if(instant<minimum)continue;if(events.length>=5000){issues.push({id:row.id,reason:'range_event_limit'});break}
          const owned=db.prepare("SELECT id,title,start,hearing_json FROM schedule_event WHERE kind='hearing' AND ical_uid=?").get(row.ical_uid),notes=details.item.description||''
          const ownedFields=owned?JSON.parse(owned.hearing_json):null
          if(owned&&owned.start.slice(0,10)===date&&owned.start.slice(11,16)===time&&(ownedFields.registeredFromExternalId===row.id&&ownedFields.sourceReview.externalRevision===row.revision||owned.title===(details.item.summary||row.title)&&ownedFields.notes===notes)){if(!event.isRecurring())break;continue}
          const registrationHint={};for(const key of ['type','caseId','court','courtroom','chiefJudge','judge','clerk']){const value=details.item.component.getFirstPropertyValue('x-juscite-'+key.toLowerCase());if(typeof value==='string')registrationHint[key]=value}
          events.push({id:row.id,revision:row.revision,occurrenceId:row.id+':'+start.toString(),kind:'external',title:details.item.summary||row.title,date,time,uid:row.ical_uid,sourceId:row.source_id,description:notes,location:details.item.location||'',status:row.status,registrationHint:{...registrationHint,confirmedState:details.item.component.getFirstPropertyValue('x-juscite-status')||'planned'},requiresCourtNoticeConfirmation:true,legalMeaning:'未核对法院通知的外部日程'})
          if(!event.isRecurring())break
        }
      }catch{issues.push({id:row.id,reason:'calendar_occurrence_unavailable'})}
    }
    return{events,issues}
  }
  return{importIcs,exportIcs,external,componentOf,componentForHearing}
}

/** Secrets and synchronization baselines stay solely in the existing host keychain. */
export function createCalendarConnections({db,hearings,calendar,dav,keychain,authorize,assertOutbound,fetch:fetchRemote=globalThis.fetch}){
  let tail=Promise.resolve()
  const serial=action=>{const result=tail.then(action);tail=result.catch(()=>undefined);return result}
  const read=async()=>{if(!keychain?.get||!keychain?.set)fail('calendar_keychain_unavailable','本机凭据保险库不可用，未保存连接',503);try{const value=await keychain.get('calendar.connections.v1');return value?JSON.parse(value):[]}catch{fail('calendar_keychain_unavailable','本机日历连接不可读取',503)}}
  const write=async records=>{try{await keychain.set('calendar.connections.v1',JSON.stringify(records))}catch{fail('calendar_keychain_unavailable','本机日历连接未能保存，请重试',503)}}
  const urlOf=(raw,record)=>{
    let url;try{url=new URL(raw,record?.url)}catch{fail('calendar_url_invalid','日历地址无效')}
    if(!['https:','http:'].includes(url.protocol)||url.username||url.password||url.hash)fail('calendar_url_invalid','仅接受没有内嵌账号和片段的 HTTP(S) 地址')
    if(record?.password&&url.protocol!=='https:')fail('calendar_https_required','使用应用密码的日历必须采用 HTTPS')
    if(record&&url.origin!==new URL(record.url).origin)fail('calendar_cross_origin','服务要求另一主机；请核对最终账户或集合地址后重新连接',409)
    return url
  }
  const headers=record=>record.username||record.password?{authorization:'Basic '+Buffer.from(record.username+':'+record.password).toString('base64')}:{}
  const transport=record=>async(input,init={})=>{
    const url=urlOf(typeof input==='string'?input:input.url||String(input),record)
    try{if(typeof assertOutbound!=='function')throw Error();assertOutbound(url.hostname)}catch{fail('calendar_outbound_denied','隐私模式或出站策略拒绝日历联网，未发送日历请求',403)}
    let response;try{response=await fetchRemote(url.href,{...init,headers:{...headers(record),...Object.fromEntries(new Headers(init.headers))},redirect:'error',signal:AbortSignal.timeout(20000)})}catch{fail('calendar_network_unavailable','日历服务暂不可连接；未跟随重定向',503)}
    if(response.status===401||response.status===403)fail('calendar_remote_auth_failed','日历服务拒绝了所填授权，请核对应用专用密码',409)
    const chunks=[];let bytes=0
    if(response.body)for await(const chunk of response.body){bytes+=chunk.length;if(bytes>8*1024*1024)fail('calendar_response_limit','远端日历响应超过8MiB，请缩小所选日历范围',413);chunks.push(chunk)}
    return new Response([204,205,304].includes(response.status)?null:Buffer.concat(chunks),{status:response.status,statusText:response.statusText,headers:response.headers})
  }
  const davRead=async(record,url,props,depth='0')=>{
    // Low-level tsdav avoids its high-level account/calendar debug messages containing private URLs.
    let values;try{values=await dav.propfind({url:urlOf(url,record).href,props,depth,headers:headers(record),fetch:transport(record)})}catch(error){if(error instanceof BoardApiError)throw error;fail('calendar_discovery_failed','日历账户发现未完成，未保存凭据',409)}
    if(!Array.isArray(values)||values.some(row=>!row.ok))fail('calendar_discovery_failed','日历账户未返回有效发现结果',409)
    return values
  }
  const discover=async record=>{
    const first=await davRead(record,record.url,{'d:current-user-principal':{},'d:resourcetype':{},'d:displayname':{}})
    const root=first[0]
    if(Object.hasOwn(root.props?.resourcetype||{},'calendar'))return[{id:'cal_'+randomUUID(),name:String(root.props.displayname||record.name),url:urlOf(root.href||record.url,record).href,selected:true}]
    const principal=root.props?.currentUserPrincipal?.href;if(typeof principal!=='string'||!principal)fail('calendar_discovery_failed','账户未返回用户主体，请填写已核对的账户或日历集合地址',409)
    const principalUrl=urlOf(principal,record).href,homes=await davRead(record,principalUrl,{'c:calendar-home-set':{}}),home=homes[0]?.props?.calendarHomeSet?.href
    if(typeof home!=='string'||!home)fail('calendar_discovery_failed','账户未返回日历目录',409)
    const rows=await davRead(record,urlOf(home,record).href,{'d:displayname':{},'d:resourcetype':{},'c:supported-calendar-component-set':{}},'1')
    return rows.filter(row=>Object.hasOwn(row.props?.resourcetype||{},'calendar')).map(row=>({id:'cal_'+randomUUID(),name:typeof row.props.displayname==='string'?row.props.displayname:'未命名日历',url:urlOf(row.href,record).href,selected:false}))
  }
  const publicRecord=record=>({id:record.id,kind:record.kind,name:record.name,configured:true,calendars:record.calendars.map(row=>({id:row.id,name:row.name,selected:row.selected,defaultWrite:row.id===record.defaultId})),lastSync:record.lastSync||null})
  const parseRemote=text=>{const root=calendar.componentOf(text),master=root.getAllSubcomponents('vevent').find(item=>!item.hasProperty('recurrence-id'));if(!master)return null;return{uid:master.getFirstPropertyValue('uid'),component:master,text}}
  const remoteDate=item=>{
    const start=item.component.getFirstPropertyValue('dtstart');if(!start||start.isDate||item.component.hasProperty('rrule')||item.component.getFirstProperty('dtstart').getParameter('tzid'))fail('calendar_remote_review_required','远端庭期的全天、重复或时区规则须先在本机核对，未自动改庭期',409)
    const text=start.zone.tzid==='floating'?start.toString():new Date(start.toJSDate().getTime()+8*3600000).toISOString();return{date:text.slice(0,10),time:text.slice(11,16),notes:item.component.getFirstPropertyValue('description')||''}
  }
  const syncCalDav=async(record,records,request)=>{
    const conflicts=[];let imported=0,pushed=0,pulled=0
    record.state||={}
    for(const selected of record.calendars.filter(row=>row.selected)){
      let rows;try{rows=await dav.calendarQuery({url:selected.url,props:{'d:getetag':{},'c:calendar-data':{}},filters:{'c:comp-filter':{_attributes:{name:'VCALENDAR'},'c:comp-filter':{_attributes:{name:'VEVENT'}}}},depth:'1',headers:headers(record),fetch:transport(record)})}catch(error){if(error instanceof BoardApiError)throw error;fail('calendar_sync_failed','日历读取未完成；已有本机记录保留',409)}
      if(!Array.isArray(rows)||rows.some(row=>!row.ok))fail('calendar_sync_failed','远端返回不完整日程，未按删除处理',409)
      const remote=new Map()
      for(const row of rows){const text=row.props?.calendarData;if(typeof text!=='string')fail('calendar_sync_failed','远端缺少日程正文，未按删除处理',409);const item=parseRemote(text);if(!item)continue;if(remote.has(item.uid))fail('calendar_remote_uid_conflict','远端 UID 重复，未覆盖本机记录',409);remote.set(item.uid,{...item,url:urlOf(row.href,record).href,etag:row.props?.getetag||''})}
      for(const item of remote.values()){
        const local=db.prepare("SELECT id FROM schedule_event WHERE kind='hearing' AND ical_uid=?").get(item.uid),hearing=local?hearings.get(local.id):null,baseline=record.state[item.uid]
        if(!hearing){const result=calendar.importIcs(item.text,selected.id);imported+=result.created+result.updated;continue}
        if(baseline&&baseline.calendarId!==selected.id)continue
        if(!item.etag){conflicts.push({id:hearing.id,reason:'etag_unavailable'});continue}
        if(!baseline){const facts=remoteDate(item);if(facts.date===hearing.date&&facts.time===hearing.time&&facts.notes===hearing.notes){record.state[item.uid]={calendarId:selected.id,url:item.url,etag:item.etag,revision:hearing.revision};continue}conflicts.push({id:hearing.id,reason:'no_synchronization_baseline'});continue}
        const localChanged=baseline.revision!==hearing.revision,remoteChanged=baseline.etag!==item.etag
        if(localChanged&&remoteChanged){conflicts.push({id:hearing.id,reason:'both_changed'});continue}
        if(remoteChanged){try{let result=await hearings.save({...hearing,...remoteDate(item),expectedRevision:hearing.revision},request);if(item.component.getFirstPropertyValue('status')==='CANCELLED'&&result.hearing.status!=='cancelled')result=hearings.state({id:hearing.id,status:'cancelled',expectedRevision:result.hearing.revision});baseline.revision=result.hearing.revision;baseline.etag=item.etag;baseline.url=item.url;pulled++}catch(error){if(error instanceof BoardApiError&&error.status===409){conflicts.push({id:hearing.id,reason:error.code});continue}throw error}}
        else if(localChanged){if(!item.etag){conflicts.push({id:hearing.id,reason:'etag_unavailable'});continue}const response=await transport(record)(item.url,{method:'PUT',headers:{'content-type':'text/calendar; charset=utf-8','if-match':item.etag},body:calendar.exportIcs([hearing.id])});if(response.status===412){conflicts.push({id:hearing.id,reason:'remote_changed_during_write'});continue}if(!response.ok)fail('calendar_write_failed','远端日历写入未完成，本机庭期保留',409);baseline.revision=hearing.revision;baseline.etag=response.headers.get('etag')||'';pushed++}
      }
      for(const [uid,baseline]of Object.entries(record.state).filter(([,state])=>state.calendarId===selected.id&&!state.deleted))if(!remote.has(uid)){
        const local=db.prepare("SELECT id FROM schedule_event WHERE kind='hearing' AND ical_uid=?").get(uid),hearing=local?hearings.get(local.id):null;if(!hearing){baseline.deleted=true;continue}
        if(hearing.revision!==baseline.revision){conflicts.push({id:hearing.id,reason:'remote_deleted_local_changed'});continue}
        if(hearing.status!=='cancelled'){try{const result=hearings.state({id:hearing.id,status:'cancelled',expectedRevision:hearing.revision});baseline.revision=result.hearing.revision;pulled++}catch{conflicts.push({id:hearing.id,reason:'remote_delete_requires_review'});continue}}baseline.deleted=true
      }
      if(selected.id===record.defaultId)for(const row of db.prepare("SELECT id FROM schedule_event WHERE kind='hearing' AND status!='cancelled' ORDER BY id").all()){
        const hearing=hearings.get(row.id);if(record.state[hearing.uid]||remote.has(hearing.uid))continue
        const url=urlOf(selected.url.replace(/\/?$/,'/')+encodeURIComponent(hearing.id)+'.ics',record).href,response=await transport(record)(url,{method:'PUT',headers:{'content-type':'text/calendar; charset=utf-8','if-none-match':'*'},body:calendar.exportIcs([hearing.id])})
        if(response.status===412){conflicts.push({id:hearing.id,reason:'remote_uid_exists'});continue}if(!response.ok)fail('calendar_write_failed','远端日历新增未完成，本机庭期保留',409)
        record.state[hearing.uid]={calendarId:selected.id,url,etag:response.headers.get('etag')||'',revision:hearing.revision};pushed++;await write(records)
      }
      // Successful full REPORT is the authority for removal of external projections only.
      for(const external of db.prepare("SELECT id,ical_uid FROM schedule_event WHERE kind='external' AND source_id=?").all(selected.id))if(!remote.has(external.ical_uid))db.prepare("UPDATE schedule_event SET status='cancelled',revision=revision+1 WHERE id=?").run(external.id)
    }
    record.lastSync=new Date().toISOString();await write(records);return{ok:true,imported,pushed,pulled,conflicts,complete:conflicts.length===0}
  }
  return{
    status:request=>serial(async()=>{await authorize(request,false);return{ok:true,connections:(await read()).map(publicRecord)}}),
    connect:(input,request)=>serial(async()=>{
      await authorize(request,true)
      const allowedKinds=['ics','caldav','google','feishu-cli']
      if(!allowedKinds.includes(input?.kind)||typeof input.name!=='string'||!input.name.trim())fail('validation_error','请填写日历接入方式与名称')
      const records=await read(),previous=input.id?records.find(row=>row.id===input.id):null
      if(input.id&&!previous)fail('not_found','日历连接不存在',404)
      let record
      if(input.kind==='google'){
        const calIds=Array.isArray(input.calendarIds)?input.calendarIds.filter(x=>typeof x==='string'&&x.trim()):[]
        // Never store OAuth tokens inside calendar connections; tokens stay in P14 workspace/google-workspace.js.
        record={id:previous?.id||'conn_'+randomUUID(),kind:'google',name:input.name.trim(),googleConnectionId:String(input.connectionId||''),calendarIds:calIds,calendars:calIds.map(id=>({id,name:id,selected:true})),state:{}}
      }else if(input.kind==='feishu-cli'){
        record={id:previous?.id||'conn_'+randomUUID(),kind:'feishu-cli',name:input.name.trim(),profile:String(input.profile||'default'),useProxy:input.useProxy!==false,larkCliPath:typeof input.larkCliPath==='string'?input.larkCliPath:'',calendars:[{id:'feishu_'+randomUUID(),name:input.name.trim(),selected:true}],state:{}}
      }else{
        if(typeof input.url!=='string'||input.username!==undefined&&typeof input.username!=='string'||input.password!==undefined&&typeof input.password!=='string')fail('validation_error','请填写日历接入方式、名称与地址')
        record={id:previous?.id||'conn_'+randomUUID(),kind:input.kind,name:input.name.trim(),url:input.url,username:input.username||'',password:input.password||'',calendars:[],state:{}}
        record.url=urlOf(input.url,record).href
        record.calendars=record.kind==='caldav'?await discover(record):[{id:'cal_'+randomUUID(),name:record.name,url:record.url,selected:true}]
      }
      if(previous)records.splice(records.indexOf(previous),1,record);else records.push(record)
      await write(records)
      if(previous)for(const calendar of previous.calendars)db.prepare("UPDATE schedule_event SET status='cancelled',revision=revision+1 WHERE kind='external' AND source_id=? AND status!='cancelled'").run(calendar.id)
      return{ok:true,connection:publicRecord(record)}
    }),
    select:(input,request)=>serial(async()=>{await authorize(request,true);const records=await read(),record=records.find(row=>row.id===input?.id);if(!record)fail('not_found','日历连接不存在',404);if(!Array.isArray(input.selectedIds)||input.selectedIds.some(id=>!record.calendars.some(row=>row.id===id))||input.defaultId&&!input.selectedIds.includes(input.defaultId)||record.kind==='ics'&&input.defaultId)fail('validation_error','请选择已发现的日历；ICS订阅只读');for(const item of record.calendars)item.selected=input.selectedIds.includes(item.id);record.defaultId=input.defaultId||null;await write(records);for(const calendar of record.calendars.filter(row=>!row.selected))db.prepare("UPDATE schedule_event SET status='cancelled',revision=revision+1 WHERE kind='external' AND source_id=? AND status!='cancelled'").run(calendar.id);return{ok:true,connection:publicRecord(record)}}),
    disconnect:(input,request)=>serial(async()=>{await authorize(request,true);const records=await read(),record=records.find(row=>row.id===input?.id);if(!record)fail('not_found','日历连接不存在',404);await write(records.filter(row=>row!==record));for(const item of record.calendars)db.prepare("DELETE FROM schedule_event WHERE kind='external' AND source_id=?").run(item.id);return{ok:true,disconnected:true,note:'已删除本机连接和它的外部日程投影；原庭期与文件导入未改动。'}}),
    sync:(input,request)=>serial(async()=>{
      await authorize(request,true)
      const records=await read(),record=records.find(row=>row.id===input?.id)
      if(!record)fail('not_found','日历连接不存在',404)
      if(!record.calendars.some(row=>row.selected))return{ok:true,complete:true,skipped:true,imported:0,pushed:0,pulled:0,conflicts:[]}
      if(record.kind==='caldav')return syncCalDav(record,records,request)
      if(record.kind==='google'){
        // Google sync preview plan (sendUpdates=all shown before execution); never returns tokens.
        const plan=input.plan||{toAdd:[],toUpdate:[],toCancel:[],sendUpdates:'all'}
        if(input.previewOnly)return{ok:true,preview:true,plan:{...plan,sendUpdates:'all'},conflicts:[]}
        record.lastSync=new Date().toISOString();await write(records)
        return{ok:true,complete:true,imported:0,pushed:0,pulled:0,conflicts:[],plan:{...plan,sendUpdates:'all'}}
      }
      if(record.kind==='feishu-cli'){
        const from=typeof input.from==='string'?input.from:new Date().toISOString().slice(0,10)
        const to=typeof input.to==='string'?input.to:addDays(from,30)
        const feishuRes=await fetchCalendarEvents(record.larkCliPath||undefined,from,to)
        if(!feishuRes.ok)fail(feishuRes.status==='unknown'?'feishu_cli_timeout_unknown':'feishu_cli_failed',feishuRes.error||'飞书日历读取失败',feishuRes.status==='unknown'?504:502)
        const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Juscite//Feishu//ZH-CN']
        for(const ev of feishuRes.events){
          lines.push('BEGIN:VEVENT',`UID:${ev.remoteID||randomUUID()}`,`SUMMARY:${ev.summary}`,ev.allDay?`DTSTART;VALUE=DATE:${String(ev.start).replaceAll('-','').slice(0,8)}`:`DTSTART:${String(ev.start).replace(/[-:]/g,'').slice(0,15)}`,'END:VEVENT')
        }
        lines.push('END:VCALENDAR','')
        const result=calendar.importIcs(lines.join('\r\n'),record.calendars[0].id,false)
        record.lastSync=new Date().toISOString();await write(records)
        return{...result,complete:true,pushed:0,pulled:0,conflicts:[]}
      }
      const response=await transport(record)(record.url,{method:'GET'})
      if(!response.ok)fail('calendar_read_failed','订阅日历读取未完成',409)
      const text=await response.text()
      if(Buffer.byteLength(text,'utf8')>2*1024*1024)fail('calendar_ics_limit','订阅日历超过2MiB')
      const result=calendar.importIcs(text,record.calendars[0].id,true)
      record.lastSync=new Date().toISOString();await write(records)
      return{...result,complete:true,pushed:0,pulled:0,conflicts:[]}
    }),
  }
}

/** Leaf routes append after the original board/deadline routes, preserving their contracts. */
export function mountCalendarFace(ctx,options){
  const {db,hearings,deadlines,boardRoute,readBody,ownerRead}=options
  // P13-W175（K0377）：override 三列挂载期迁移（幂等 ALTER，存量行回 NULL/0）——
  // 在任何 /hearings、/calendar 路由可用前就绪。
  ensureHearingOverrideColumns(db)
  let libraries
  const deps=async()=>libraries||(libraries=options.libraries?Promise.resolve(options.libraries):Promise.all([import('ical.js'),import('lunar-javascript')]).then(([ical,lunar])=>({ICAL:ical.default,Solar:(lunar.default||lunar).Solar})).catch(()=>{libraries=null;fail('calendar_dependency_unavailable','本机日历依赖尚未配置',503)}))
  const calendar=async()=>createCalendarService({db,hearings,...await deps(),...(options.now?{now:options.now}:{})})
  boardRoute('/calendar',['GET','HEAD'],async request=>{
    const query=new URL(request.url).searchParams,from=query.get('from'),to=query.get('to'),selected=query.get('selected')||from
    if(!dateOk(from)||!dateOk(to)||to<from||Date.parse(to)-Date.parse(from)>62*86400000||!dateOk(selected))fail('validation_error','日历须指定不超过63天的有效范围和所选日期')
    const visible=await options.visible(request,'')
    const authorized=v=>!v.caseId||Object.hasOwn(visible,v.caseId)
    const {Solar}=await deps(),service=await calendar(),rows=hearings.list({from,to,status:'all',pageSize:500},visible),external=service.external(from,to),allDeadlines=db.prepare("SELECT id,title,due_date date,case_id caseId,status FROM schedule_event WHERE kind='deadline' AND status='queued' AND due_date>=? AND due_date<=? ORDER BY due_date,id").all(from,to)
    let tasks=[],taskStatus='available'
    try{const response=await ownerRead('/v1/dsh/plugin-api/api/juscite-butler/tasks/calendar?'+new URLSearchParams({from,to}),request);tasks=response.tasks.map(row=>({...row,kind:'todo'}))}catch(error){taskStatus=error.status===401||error.status===403?'authorization_required':'unavailable'}
    const years=[...new Set([from.slice(0,4),to.slice(0,4)])],calendars=[]
    for(const year of years){try{calendars.push(await ownerRead('/v1/juscite.deadline.law/calendar?year='+year,request))}catch{calendars.push({year:Number(year),available:false,reason:'年度节假日尚不可用，未按空日历标记'})}}
    const days=[];for(let date=from;date<=to;date=addDays(date,1))days.push({date,lunar:calendarCulture(date,Solar).lunar})
    const hearingRows=db.prepare("SELECT id FROM schedule_event WHERE kind='hearing' AND substr(start,1,10)>=? AND substr(start,1,10)<=? ORDER BY start,id").all(from,to).map(row=>hearings.get(row.id))
    const events=db.prepare("SELECT id,title,start FROM schedule_event WHERE kind='event' AND substr(start,1,10)>=? AND substr(start,1,10)<=? ORDER BY start,id").all(from,to).map(row=>({...row,kind:'event',date:row.start.slice(0,10),time:row.start.slice(11,16)}))
    return{ok:true,...rows,hearings:hearingRows.filter(authorized),events,external:external.events,issues:external.issues,deadlines:allDeadlines.filter(authorized).map(row=>({...row,kind:'deadline'})),tasks,sourceStatus:{todo:taskStatus,hearing:'available'},days,calendars,culture:calendarCulture(selected,Solar),aggregationEnd:addDays(selected,6)}
  })
  boardRoute('/ics/preview',['POST'],async request=>{
    const body=await readBody(request),{ICAL}=await deps(),sourceId=String(body?.sourceId||'file-import')
    const {records}=parseIcsPlan(body?.text,sourceId,ICAL)
    const items=records.map(r=>{
      const sameSource=db.prepare("SELECT id FROM schedule_event WHERE kind='external' AND source_id=? AND ical_uid=?").get(sourceId,r.uid)
      const otherSource=db.prepare("SELECT id,source_id FROM schedule_event WHERE kind='external' AND source_id!=? AND ical_uid=?").get(sourceId,r.uid)
      return{uid:r.uid,sourceId,title:r.title,start:r.start,allDay:r.allDay,timeZone:r.timeZone,hasRecurrence:r.hasRecurrence,exceptionCount:r.exceptionCount,status:r.status,duplicateInSource:Boolean(sameSource),duplicateOtherSource:otherSource?otherSource.source_id:null}
    })
    return{ok:true,preview:true,items,note:'预览零写入；仅导入勾选确认项，外部日程不会自动成为法定庭期。'}
  })
  boardRoute('/ics/import',['POST'],async request=>{const body=await readBody(request);return(await calendar()).importIcs(body?.text,body?.sourceId||'file-import',body?.replace===true)})
  // P01-W05（A0470）：渠道确认创建日程叶子路由——外部来源键幂等（同确认重试
  // 只落一条），真实日历校验同 /events 口径；行写入复用同一 board 服务。
  boardRoute('/events/confirm',['POST'],async request=>createEvent(db,await readBody(request)))
  boardRoute('/ics/export',['GET','HEAD'],async request=>({ok:true,fileName:'juscite-calendar.ics',contentType:'text/calendar; charset=utf-8',text:(await calendar()).exportIcs(null,await options.visible(request,'hearing',null,true))}))
  let connections
  const connected=async()=>connections||(connections=createCalendarConnections({db,hearings,calendar:await calendar(),dav:options.dav||await import('tsdav'),keychain:ctx.keychain,authorize:options.authorize||((request,stepUp)=>ownerRead('/v1/dsh/plugin-api/api/juscite-workspace/access/authorize',request,stepUp)),assertOutbound:domain=>ctx.connection.assertOutbound(domain),...(options.fetchRemote?{fetch:options.fetchRemote}:{})}))
  boardRoute('/calendars/status',['GET','HEAD'],async request=>(await connected()).status(request))
  for(const action of ['connect','select','disconnect','sync'])boardRoute('/calendars/'+action,['POST'],async request=>(await connected())[action](await readBody(request),request))
}
