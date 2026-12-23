import {fail} from './upstream/litigation-charts/env.js'

export const providers=['google','azure']
const tiles={offline:null,osm:'https://tile.openstreetmap.org/{z}/{x}/{y}.png'}
const coord=(lat,lng)=>Number.isFinite(lat)&&Math.abs(lat)<=90&&Number.isFinite(lng)&&Math.abs(lng)<=180
function normalize(row,index){
  if(!['manual','confirmed'].includes(row?.source)||!['city','state','country'].includes(row.band)||
     ['name','document','quote'].some(k=>typeof row[k]!=='string'||!row[k].trim()||row[k].length>4000))fail('geo_invalid_source:'+index)
  const {name,document,quote,source,band,lat,lng}=row
  const geocoded=coord(lat,lng)
  if(!geocoded&&(lat!=null||lng!=null))fail('geo_invalid_coordinate:'+index)
  return {name,source,document,quote,band,canonical_name:name,geocoded,lat:lat??null,lng:lng??null,
    status:geocoded?'provided':'unencoded',attempts:[]}
}
async function lookup(provider,name,{getSecret,assertOutbound,fetchImpl=fetch,signal,recheck},attempt){
  const google=provider==='google'
  const url=new URL(google?'https://maps.googleapis.com/maps/api/geocode/json':'https://atlas.microsoft.com/geocode')
  const headers={}
  await assertOutbound(url.hostname)
  const secret=await getSecret(provider)
  if(!secret)return 'missing_key'
  if(google){
    url.searchParams.set('address',name)
    url.searchParams.set('key',secret)
  }else{
    url.searchParams.set('query',name)
    url.searchParams.set('api-version','2023-06-01')
    headers['subscription-key']=secret
  }
  await recheck()
  signal.throwIfAborted()
  attempt.sent=true
  const timer=AbortSignal.timeout(10000)
  try{
    const response=await fetchImpl(url,{headers,redirect:'error',signal:AbortSignal.any([signal,timer])})
    if(!response.ok)return 'http_'+response.status
    const body=await response.json()
    if(google&&body.status!=='OK')return body.status==='ZERO_RESULTS'?'no_result':'provider_error'
    const hit=google?body.results?.[0]:body.features?.[0]
    if(!hit)return 'no_result'
    const lat=google?hit.geometry?.location?.lat:hit.geometry?.coordinates?.[1]
    const lng=google?hit.geometry?.location?.lng:hit.geometry?.coordinates?.[0]
    const canonical_name=google?hit.formatted_address:hit.properties?.address?.formattedAddress
    if(!coord(lat,lng)||typeof canonical_name!=='string'||!canonical_name)return 'invalid_result'
    return {canonical_name,lat,lng,geocoded:true,status:provider}
  }catch{
    return signal.aborted?'cancelled':timer.aborted?'timeout':'network_error'
  }
}
export async function geocode(input,services){
  const {pins:rows,provider='google',tile='offline'}=input
  if(!Object.hasOwn(tiles,tile)||typeof tile!=='string')fail('geo_tile_denied')
  if(!providers.includes(provider)||!Array.isArray(rows)||!rows.length||rows.length>500)fail('geo_input_invalid')
  const pins=rows.map(normalize),online=input.confirmed===true
  let template=null
  if(tile==='osm'&&input.confirmTiles===true){
    await services.assertOutbound('tile.openstreetmap.org')
    template=tiles.osm
  }
  if(online)for(const pin of pins){
    if(pin.geocoded||services.signal.aborted)continue
    for(const id of [provider,...providers.filter(id=>id!==provider)]){
      const attempt={provider:id,sent:false}
      pin.attempts.push(attempt)
      const hit=await lookup(id,pin.name,services,attempt).catch(error=>{
        if(error.vizStatus)throw error
        return services.signal.aborted?'cancelled':'permission_or_secret_unavailable'
      })
      if(typeof hit!=='string'){Object.assign(pin,hit);attempt.status='success';break}
      pin.status=attempt.status=hit
      if(services.signal.aborted)break
    }
  }
  const attempts=pins.flatMap(pin=>pin.attempts).filter(a=>a.sent)
  return {pins,online,template,provider,cancelled:services.signal.aborted,requests:attempts.length,
    success:attempts.filter(a=>a.status==='success').length,unencoded:pins.filter(p=>!p.geocoded).length}
}
