/** 快递100 实时轨迹 provider（P11-W56/A0806）。
 * 来源登记（许可与差异见 plugins/dsh-engine/PROVENANCE.md 本包节）：
 *   CaseWorkspace src-tauri/src/express/mod.rs（20261206_克隆，PolyForm-Noncommercial-1.0.0；
 *   许可全文随包复制为 plugins/dsh-engine/cases/LICENSE-upstream.txt）。
 *   只取 sign/build_param/query/state_text/is_delivered 协议段转写为 Node fetch；
 *   原 http500/空 data 的「Unknown 成功」与 refresh 吞错改为真实 HTTP 状态＋具名
 *   业务错误＋逐单 error；原 express_tracks.json 本地台账与凭据桥不复制（本产品
 *   寄收台账在 case_couriers 表，密钥沿宿主 keychain 参数注入）。
 * MD5 只因快递100 协议需要（大写 MD5(param+key+customer)），不构成通用 hash 体系。
 */
import {createHash} from 'node:crypto'
import {NamedApiError} from './index.js'

export const KUAIDI100_ENDPOINT='https://poll.kuaidi100.com/poll/query.do'
export const KUAIDI100_TIMEOUT_MS=30_000

/** 大写 MD5(param + key + customer)。 */
export function courierSign(param,key,customer){
 return createHash('md5').update(param+key+customer).digest('hex').toUpperCase()
}

/** 查询 param JSON：resultv2=4；phone 非空才带（顺丰/中通必填，否则快递100 回 408）。 */
export function buildCourierParam(com,num,phone){
 const value={com,num:String(num??'').trim(),resultv2:'4'}
 if(String(phone??'').trim())value.phone=String(phone).trim()
 return JSON.stringify(value)
}

/** 物流状态码 → 文案（协议固定表；未知如实「未知」）。 */
export function courierStateText(state){
 return {'0':'在途','1':'已揽收','2':'疑难','3':'已签收','4':'退签','5':'派送中','6':'退回','7':'转投'}[String(state??'')]||'未知'
}

/** state 以 "3" 开头（签收）视为物流已送达，可停自动刷新；法律送达仍由律师人工确认。 */
export function courierIsDelivered(state){
 return String(state??'').startsWith('3')
}

/** 实时查询一个运单。密钥/出站闸/transport 都经参数注入（keychain 由 couriers.js 读出）。
 * 失败一律具名 NamedApiError：HTTP 非 200 / 非 JSON / result=false（带 returnCode，
 * 快递100 的 408/401/500 都从这里原样透出）/ 缺 data；不把任何失败冒充 Unknown 成功。 */
export async function queryCourierTrack({customer,key,com,num,phone,authorizeOutbound,fetchImpl,signal,timeoutMs=KUAIDI100_TIMEOUT_MS}){
 const invalid=(code,message,status,extra)=>new NamedApiError(code,message,status,extra)
 if(!String(customer??'').trim()||!String(key??'').trim())throw invalid('courier_unconfigured','未配置快递100 customer/key，请先在寄收记录里配置查询凭据',503)
 if(!String(num??'').trim())throw invalid('invalid_request','运单号不能为空',400)
 if(typeof authorizeOutbound!=='function')throw invalid('courier_outbound_gate_unavailable','出站闸不可用，为不静默外发拒绝查询',503)
 const param=buildCourierParam(com,num,phone)
 authorizeOutbound(new URL(KUAIDI100_ENDPOINT).hostname)
 const signature=courierSign(param,key,customer)
 const deadline=AbortSignal.timeout(timeoutMs)
 const combined=signal?AbortSignal.any([signal,deadline]):deadline
 const doFetch=fetchImpl||globalThis.fetch
 let response
 try{
  response=await doFetch(KUAIDI100_ENDPOINT,{method:'POST',redirect:'error',
   headers:{'content-type':'application/x-www-form-urlencoded'},
   body:new URLSearchParams({customer,sign:signature,param}).toString(),signal:combined})
 }catch(error){
  if(signal?.aborted)throw invalid('courier_cancelled','快递查询已取消',499)
  throw invalid('courier_timeout',deadline.aborted?'快递查询超时，未取得轨迹':'快递查询请求失败：'+(error instanceof Error?error.message:String(error)),504)
 }
 if(!response.ok)throw invalid('courier_http_error','快递100 返回 HTTP '+response.status+'，未取得轨迹（不冒充 Unknown 成功）',502,{httpStatus:response.status})
 let text
 try{text=await response.text()}
 catch(error){
  if(signal?.aborted)throw invalid('courier_cancelled','快递查询已取消',499)
  throw invalid('courier_response_invalid','快递100 响应读取失败',502)
 }
 let value
 try{value=JSON.parse(text)}
 catch{
  throw invalid('courier_response_invalid','快递100 响应非 JSON：'+text.slice(0,200),502)
 }
 if(value&&value.result===false){
  const returnCode=value.returnCode!==undefined?String(value.returnCode):''
  throw invalid('courier_query_failed','快递100 查询失败（returnCode '+(returnCode||'未知')+'）：'+(typeof value.message==='string'&&value.message?value.message:'查询失败'),502,
   {returnCode})
 }
 const rows=value?.data
 if(!Array.isArray(rows))throw invalid('courier_response_invalid','快递100 响应缺少轨迹数据，未冒充成功',502)
 const state=typeof value.state==='string'?value.state:''
 return{
  com:String(com),num:String(num).trim(),state,stateText:courierStateText(state),
  isDelivered:courierIsDelivered(state),
  nodes:rows.map(item=>({
   time:String(item?.ftime??item?.time??''),
   context:String(item?.context??''),
  })),
  pollTime:new Date().toISOString(),
 }
}
