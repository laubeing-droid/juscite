import { existsSync, unlinkSync, writeFileSync, readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import type { ShellContext } from './ipc.js'
import { assertRuntimeOutbound } from './outbound-policy.js'

type Credentials = { cookie:string; bkn:string }
type Verification = { status:number; libraries?:{id:string}[]; credentials?:Credentials }
/** Build-time authorization boundary. No renderer/settings/server supplied adapter.
 * Only an audited official consent flow, isolated session without preload, may be linked. */
export interface ImaContract {
  origin:string
  command:string
  args:string[]
  authorize(signal:AbortSignal):Promise<Credentials>
  verify(credentials:Credentials,signal:AbortSignal):Promise<Verification>
  clearSession():Promise<void>
}
// No verified official read-only catalog + Q&A contract in this distribution.
const verifiedContract:ImaContract|null=null
const key='ima.session.v1'
const serverId='ima-knowledge-base'
type Session = Credentials & { generation:string; count:number }
type State='not_configured'|'configured'|'valid'|'expired'|'network_error'|'capturing'
const messages:Record<State,string>={
  not_configured:'未配置',configured:'已保存，尚未核实',valid:'授权验证通过',
  expired:'授权已过期',network_error:'验证失败或超时',capturing:'等待授权'
}
export function createImaAuth(ctx:ShellContext,contract:ImaContract|null=verifiedContract){
  const config=ctx.mcpConfiguration
  const marker=config?.path+'.ima-active'
  let state:State=ctx.secrets.has(key)?'configured':'not_configured'
  let operation:AbortController|undefined
  let pending=false,count=0,revision=0,loggingOut=false
  const stop=()=>{operation?.abort();operation=undefined}
  const clearLease=()=>{if(config&&existsSync(marker))unlinkSync(marker)}
  const view=()=>{
    const configured=ctx.secrets.has(key)
    const status=state==='configured'||state==='capturing'?'unverified':state
    return {kind:state,configured,cookie:configured,bkn:configured,status,knowledgeBaseCount:count,
      loggedIn:!!contract&&state==='valid'&&!pending,pendingReconnect:pending,
      message:!contract?'官方只读目录与问答契约尚未核实，仅使用本地知识库':
        pending&&state==='configured'?'授权变更待生效。下次正常启动后再核验连接，不中断当前工作。':messages[state]}
  }
  const loadImaAuth=():Session|undefined=>{
    const value=ctx.secrets.get(key)
    return value?JSON.parse(value):undefined
  }
  let injected:string|undefined
  ctx.runtime.setImaEnvironment(()=>{
    injected=undefined
    if(!contract||!config||!existsSync(marker))return {}
    try{
      const auth=loadImaAuth()
      if(!auth||readFileSync(marker,'utf8')!==auth.generation)return {}
      injected=auth.generation
      count=auth.count
      pending=true
      return {JUSCITE_IMA_BINDING:JSON.stringify({marker,generation:auth.generation,command:contract.command,args:contract.args}),
        JUSCITE_SECRET_IMA_COOKIE:auth.cookie,JUSCITE_SECRET_IMA_BKN:auth.bkn}
    }catch{state='network_error';return {}}
  })

  async function revoke(){
    injected=undefined
    clearLease()
    pending=true
    if(!contract||!config)return
    if(config.setIma(contract,false)){
      const result=await ctx.runtime.request('/v1/runtime/mcp/refresh','POST',JSON.stringify({action:'stop-disabled',serverId}))
      if(!result.ok)throw Error('ima_stop_failed')
    }
  }
  return async function run(channel:string){
    const started=revision
    const change=!['ima:auth-status','ima:get-config','ima:get-mcp-config'].includes(channel)
    if(!(await ctx.runtime.checkAccess(change)).ok)throw Error('access_denied')
    if(contract&&ctx.runtime.protectionConfigured()){
      const auth=await ctx.runtime.request('/v1/dsh/plugin-api/api/juscite-workspace/access/authorize','GET')
      const user=auth.ok&&JSON.parse(auth.body)
      if(!user?.authenticated||!user.localOwner)throw Error('access_denied')
    }
    if(started!==revision||loggingOut)return {...view(),ok:false}
    if(channel==='ima:get-mcp-config')return contract?{id:serverId,configured:ctx.secrets.has(key),pendingReconnect:pending}:
      {error:'contract_not_verified'}
    if(!change){
      if(injected&&!operation){
        const current=injected
        const reply=await ctx.runtime.request('/v1/runtime/mcp/catalog','GET')
        if(current===injected&&!operation){
          pending=!reply.ok||JSON.parse(reply.body).ima?.generation!==current
          state=pending?'configured':'valid'
        }
      }
      return view()
    }
    if(channel==='ima:auth-logout'){
      revision++
      loggingOut=true
      stop()
      count=0
      state='not_configured'
      try{
        try{await revoke()}finally{
          ctx.secrets.delete(key)
          await contract?.clearSession()
        }
        pending=false
      }finally{loggingOut=false}
      return {...view(),ok:true}
    }
    if(!contract||!config)return {...view(),ok:false}
    if(operation)return {...view(),ok:false}
    const refresh=channel==='ima:auth-refresh'
    const controller=new AbortController()
    operation=controller
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(refresh?15000:120000)])
    const current=()=>{if(operation!==controller)throw Error('ima_cancelled');signal.throwIfAborted()}
    const previous=state
    try{
      if(!ctx.secrets.isAvailable())throw Error('secure_storage_unavailable')
      await assertRuntimeOutbound(ctx.runtime,contract.origin)
      current()
      state='capturing'
      const input=refresh?loadImaAuth():await contract.authorize(signal)
      current()
      if(!input){state='not_configured';return {...view(),ok:false}}
      const checked=await contract.verify(input,signal)
      current()
      if(checked.status===401||checked.status===403){
        if(refresh){await revoke();current();count=0;state='expired'}
        else state=previous
        return {...view(),ok:false,message:'授权已过期'}
      }
      const credentials=checked.credentials||input
      if(checked.status!==200||!Array.isArray(checked.libraries)||checked.libraries.some(row=>!row?.id)||
        !credentials.cookie||!credentials.bkn||/[\r\n\0]/.test(credentials.cookie+credentials.bkn))throw Error('ima_invalid')
      if(!(await ctx.runtime.checkAccess(true)).ok)throw Error('access_denied')
      current()
      await revoke()
      current()
      const session={generation:randomUUID(),cookie:credentials.cookie,bkn:credentials.bkn,count:checked.libraries.length}
      ctx.secrets.set(key,JSON.stringify(session))
      count=session.count
      config.setIma(contract,true)
      writeFileSync(marker,session.generation,{mode:0o600})
      state='configured'
      return {...view(),ok:true,changed:true}
    }catch(error){
      if(operation===controller){
        if(refresh){injected=undefined;clearLease();pending=true}
        state=error instanceof Error&&error.name==='AbortError'&&!signal.aborted?previous:'network_error'
      }
      return {...view(),ok:false,message:state==='network_error'?messages.network_error:'授权未完成'}
    }finally{
      if(operation===controller)operation=undefined
    }
  }
}
