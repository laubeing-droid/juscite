import { randomBytes, randomUUID, createHash } from 'node:crypto'
import { mountRegistry, openRegistry, rejectIntegration as fail } from './integrations.js'
import { createWebNetwork } from './web-network.mjs'

const nonce = () => randomBytes(32).toString('base64url')
const digest = value => createHash('sha256').update(value).digest('base64url')
const tokenKey = id => 'workspace.connectors.' + id + '.token'
function checked(url, origin) {
  const u = new URL(url)
  if (u.protocol !== 'https:' || u.username || u.password || u.hash || u.search || (origin && u.origin !== origin))
    fail('connector_invalid_endpoint')
  return u
}
const validTool = value => typeof value === 'string' && /^[\w.-]{1,128}$/.test(value)
export function createConnectorsService({ dataDir, keychain, now = Date.now, assertOutbound,
  fetch = createWebNetwork({loopbackPorts:new Set(),maxResponseBytes:1024*1024}).fetch,
  active = () => true }) {
  const db = openRegistry(dataDir, 'connectors')
  db.exec("CREATE TABLE IF NOT EXISTS connectors(id TEXT PRIMARY KEY,scopePrincipalId TEXT,name TEXT,issuer TEXT,transport TEXT,clientId TEXT,status TEXT CHECK(status IN('disconnected','authorizing','ready','error')),toolCacheJson TEXT,lastRefreshAt INTEGER,lastError TEXT,createdAt INTEGER,tokenUrl TEXT,revision INTEGER DEFAULT 0);" +
    "CREATE TABLE IF NOT EXISTS connector_oauth_states(stateHash TEXT PRIMARY KEY,connectorId TEXT,verifier TEXT,expiresAt INTEGER,consumedAt INTEGER);" +
    "CREATE TABLE IF NOT EXISTS connector_approvals(id TEXT PRIMARY KEY,connectorId TEXT,tool TEXT,argsDigest TEXT,argsJson TEXT,status TEXT CHECK(status IN('pending','approved','rejected','consumed')),createdBy TEXT,createdAt INTEGER,consumedAt INTEGER,revision INTEGER);" +
    "CREATE TABLE IF NOT EXISTS connector_audit(id TEXT PRIMARY KEY,connectorId TEXT,action TEXT,tool TEXT,scope TEXT,status TEXT,durationMs INTEGER,bytes INTEGER,actor TEXT,createdAt INTEGER);" +
    "DELETE FROM connector_oauth_states;UPDATE connectors SET status='error',lastError='authorization_expired' WHERE status='authorizing';")
  const run = (sql,...args) => db.prepare(sql).run(...args)
  const all = (sql,...args) => db.prepare(sql).all(...args)
  const flow = new Map(), flights = new Map(), sessions = new Map(), controllers = new Map()
  let closed = false
  function get(id, scope) {
    if (closed || !scope || !active(scope)) fail('connector_access_denied',403)
    const c = db.prepare('SELECT * FROM connectors WHERE id=? AND scopePrincipalId=?').get(id,scope)
    if (!c) fail('connector_missing',404)
    return c
  }
  function audit(c, action, status, tool=null, start=now(), bytes=0) {
    if (!closed) run('INSERT INTO connector_audit VALUES(?,?,?,?,?,?,?,?,?,?)',randomUUID(),c.id,action,tool,c.scopePrincipalId,status,now()-start,bytes,c.scopePrincipalId,now())
  }
  function stop(id) {
    clearTimeout(flow.get(id)?.timer)
    flow.delete(id)
    controllers.get(id)?.abort()
    controllers.delete(id)
    sessions.delete(id)
    run('DELETE FROM connector_oauth_states WHERE connectorId=?',id)
  }
  function check(c) {
    const fresh=get(c.id,c.scopePrincipalId)
    if (fresh.revision!==c.revision) fail('connector_changed',409)
    return fresh
  }
  function reset(c, error) {
    check(c)
    stop(c.id)
    run("UPDATE connectors SET status=?,revision=revision+1,lastError=?,toolCacheJson='[]' WHERE id=?",error?'error':'disconnected',error,c.id)
    run("UPDATE connector_approvals SET status='rejected',argsJson=NULL,consumedAt=? WHERE connectorId=? AND status='pending'",now(),c.id)
  }
  async function send(c,url,init={}) {
    check(c)
    const target=checked(url)
    assertOutbound(target.hostname)
    if (!controllers.has(c.id)) controllers.set(c.id,new AbortController())
    const signal=AbortSignal.any([AbortSignal.timeout(15000),controllers.get(c.id).signal])
    try {
      const response=await fetch(target.href,{...init,signal,redirect:'error'})
      const text=await response.text()
      check(c)
      if (response.status===202 && !text) return {response}
      const body=JSON.parse(text.startsWith('data:')?text.slice(5).trim():text)
      return {response,body}
    } catch {
      fail(signal.aborted ? signal.reason?.name==='TimeoutError'?'connector_timeout':'connector_cancelled':'connector_unavailable',503)
    }
  }
  async function exchange(c,fields,previous) {
    const {body,response}=await send(c,c.tokenUrl,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},
      body:new URLSearchParams({client_id:c.clientId,...fields}).toString()})
    if (['invalid_grant','invalid_client','unauthorized_client'].includes(body?.error)) {
      reset(c,'reconnect_required')
      fail('reconnect_required',401)
    }
    if (!response.ok || typeof body?.access_token!=='string' || !body.access_token ||
      (body.token_type && String(body.token_type).toLowerCase()!=='bearer')) fail('token_unavailable',503)
    const token={access:body.access_token,refresh:body.refresh_token||previous?.refresh,
      expires:now()+1000*(Number(body.expires_in)>0?Number(body.expires_in):3600)}
    check(c)
    if (!previous) return token
    await storeToken(c,token)
    return token
  }
  async function storeToken(c,token) {
    check(c)
    await keychain.set(tokenKey(c.id),JSON.stringify(token))
    try {check(c)} catch(e) {
      await keychain.delete(tokenKey(c.id))
      throw e
    }
    run('UPDATE connectors SET lastRefreshAt=? WHERE id=?',now(),c.id)
  }
  function single(c,fn) {
    if (!flights.has(c.id)) flights.set(c.id,fn().finally(()=>flights.delete(c.id)))
    return flights.get(c.id)
  }
  function fresh(c) {
    if (check(c).status!=='ready') fail('reconnect_required',409)
    return single(c,async()=>{
      const token=JSON.parse(await keychain.get(tokenKey(c.id)))
      check(c)
      if (token?.access && token.expires>now()+60000) return token
      if (!token?.refresh) {reset(c,'reconnect_required');fail('reconnect_required',401)}
      return exchange(c,{grant_type:'refresh_token',refresh_token:token.refresh},token)
    })
  }
  async function rpc(c,token,method,params,session) {
    const id=method==='notifications/initialized'?undefined:randomUUID()
    const {response,body}=await send(c,c.transport,{method:'POST',headers:{authorization:'Bearer '+token.access,
      accept:'application/json, text/event-stream','content-type':'application/json',
      ...(session?.id?{'mcp-session-id':session.id}:{}),...(session?{'mcp-protocol-version':session.version}:{})},
      body:JSON.stringify({jsonrpc:'2.0',id,method,params})})
    if (!response.ok || (id && (body?.id!==id || body.jsonrpc!=='2.0' || !body.result))) fail('mcp_response_invalid',502)
    if (method==='initialize') return {id:response.headers.get('mcp-session-id'),version:body.result.protocolVersion}
    return body?.result
  }
  async function client(c,token) {
    if (!sessions.has(c.id)) sessions.set(c.id,(async()=>{
      const s=await rpc(c,token,'initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'Juscite',version:'1'}})
      await rpc(c,token,'notifications/initialized',{},s)
      return s
    })().catch(e=>{sessions.delete(c.id);throw e}))
    return sessions.get(c.id)
  }
  async function catalog(c,token) {
    const s=await client(c,token), tools=[]
    let cursor
    for (let page=0;page<10;page++) {
      const list=await rpc(c,token,'tools/list',{cursor},s)
      for (const t of list.tools) {
        if (!validTool(t.name) || [token.access,token.refresh].some(key=>key && t.name.includes(key)) || tools.some(x=>x.name===t.name)) fail('invalid_tool')
        tools.push({name:t.name,readOnly:t.annotations?.readOnlyHint===true && t.annotations?.destructiveHint!==true})
      }
      cursor=list.nextCursor
      if (!cursor) break
    }
    if (cursor) fail('tool_catalog_too_large')
    await storeToken(c,token)
    check(c)
    run("UPDATE connectors SET toolCacheJson=?,status='ready',lastError=NULL WHERE id=?",JSON.stringify(tools),c.id)
  }
  function toolFor(c,tool) {
    const descriptor=JSON.parse(c.toolCacheJson).find(t=>t.name===tool)
    if (c.status!=='ready' || !descriptor) fail('tool_unavailable',404)
    return descriptor
  }
  async function invoke(c,tool,args) {
    const start=now()
    let sent=false
    try {
      const token=await fresh(c), session=await client(c,token)
      check(c)
      sent=true
      const reply=await rpc(c,token,'tools/call',{name:tool,arguments:args},session)
      check(c)
      const result=JSON.stringify(reply)
      audit(c,'call',reply.isError?'error':'ok',tool,start,Buffer.byteLength(result))
      if ([token.access,token.refresh].some(value=>value && result.includes(value))) return {redacted:true}
      return {result:reply}
    } catch (e) {
      audit(c,'call',sent?'unknown':'blocked',tool,start)
      if (sent) fail('result_unknown_do_not_retry',502)
      throw e
    }
  }
  function cancel(c,reason) {
    if (check(c).status==='authorizing') {
      reset(c,reason)
      audit(c,'authorize',reason||'cancelled')
    }
  }
  const publicRow=({id,name,status,lastError,toolCacheJson,issuer,transport,lastRefreshAt})=>
    ({id,name,status,lastError,tools:JSON.parse(toolCacheJson),issuer,transport,lastRefreshAt})
  return {
    register({name,issuer,transport,clientId},scope) {
      if (!scope || !active(scope)) fail('connector_access_denied',403)
      if (typeof name!=='string'||!name.trim()||name.length>100||typeof clientId!=='string'||!clientId.trim()||clientId.length>256) fail('invalid_registration')
      const auth=checked(issuer), endpoint=checked(transport)
      assertOutbound(auth.hostname)
      assertOutbound(endpoint.hostname)
      const id=randomUUID()
      run("INSERT INTO connectors(id,scopePrincipalId,name,issuer,transport,clientId,status,toolCacheJson,createdAt) VALUES(?,?,?,?,?,?,'disconnected','[]',?)",id,scope,name.trim(),auth.href,endpoint.href,clientId,now())
      audit(get(id,scope),'register','ok')
      return {id}
    },
    list(_,scope) {
      return {connectors:all('SELECT * FROM connectors WHERE scopePrincipalId=? ORDER BY createdAt DESC',scope).map(publicRow),
        pending:all("SELECT id,connectorId,tool,argsJson,argsDigest FROM connector_approvals WHERE createdBy=? AND status='pending'",scope)
          .map(({argsJson,...row})=>({...row,summary:Object.keys(JSON.parse(argsJson)).slice(0,20),bytes:Buffer.byteLength(argsJson)}))}
    },
    detail:({connectorId},scope)=>publicRow(get(connectorId,scope)),
    audit:({page},scope)=>all('SELECT * FROM connector_audit WHERE scope=? ORDER BY rowid DESC LIMIT 20 OFFSET ?',scope,20*Math.min(100000,Math.max(0,Number(page)|0))),
    async remove({connectorId},scope) {
      const c=get(connectorId,scope)
      reset(c,'removal_pending')
      await flights.get(c.id)?.catch(()=>undefined)
      await keychain.delete(tokenKey(c.id))
      run('DELETE FROM connector_approvals WHERE connectorId=?',c.id)
      run('DELETE FROM connectors WHERE id=? AND scopePrincipalId=?',c.id,scope)
      audit(c,'remove','ok')
      return {}
    },
    async beginAuthorize({connectorId,redirectUri},scope) {
      const old=get(connectorId,scope), target=new URL(redirectUri)
      if (target.origin!=='http://127.0.0.1:'+target.port || !target.port || target.pathname!=='/mcp/callback' || target.href!==target.origin+target.pathname) fail('invalid_loopback')
      if (old.status==='authorizing'||old.lastError==='removal_pending'||flights.has(old.id)) fail('authorization_busy',409)
      reset(old,null)
      const c=get(connectorId,scope)
      run("UPDATE connectors SET status='authorizing' WHERE id=?",c.id)
      try {
        const issuer=new URL(c.issuer)
        const {body,response}=await send(c,issuer.origin+'/.well-known/oauth-authorization-server'+issuer.pathname.replace(/\/$/,''))
        if (!response.ok || checked(body.issuer).href!==issuer.href || !body.code_challenge_methods_supported?.includes('S256')) fail('invalid_discovery')
        const url=checked(body.authorization_endpoint,issuer.origin)
        const token=checked(body.token_endpoint,issuer.origin)
        const verifier=nonce(), state=nonce()
        url.search=new URLSearchParams({client_id:c.clientId,response_type:'code',redirect_uri:target.href,state,
          code_challenge_method:'S256',code_challenge:digest(verifier),resource:c.transport}).toString()
        check(c)
        run('UPDATE connectors SET tokenUrl=? WHERE id=?',token.href,c.id)
        run('INSERT INTO connector_oauth_states VALUES(?,?,NULL,?,NULL)',digest(state),c.id,now()+120000)
        const timer=setTimeout(()=>{if (flow.has(c.id)) {stop(c.id);run("UPDATE connectors SET status='error',lastError='authorization_expired',revision=revision+1 WHERE id=?",c.id)}},120000)
        timer.unref()
        flow.set(c.id,{verifier,redirectUri:target.href,timer})
        return {authorizationUrl:url.href,state}
      } catch(e) {
        if (!closed && active(scope) && all('SELECT 1 FROM connectors WHERE id=? AND revision=?',c.id,c.revision).length) cancel(c,'discovery_failed')
        throw e
      }
    },
    cancel:({connectorId},scope)=>{cancel(get(connectorId,scope),null);return {}},
    async completeAuthorize({connectorId,state,code}) {
      if (typeof state!=='string'||typeof code!=='string'||!code||code.length>8192) fail('invalid_callback')
      const hash=digest(state)
      const row=all('SELECT c.scopePrincipalId FROM connectors c JOIN connector_oauth_states s ON s.connectorId=c.id WHERE c.id=? AND s.stateHash=?',connectorId,hash)[0]
      const pending=flow.get(connectorId)
      if (!row || !pending) fail('authorization_expired',409)
      const c=get(connectorId,row.scopePrincipalId)
      if (!run('UPDATE connector_oauth_states SET consumedAt=? WHERE connectorId=? AND stateHash=? AND consumedAt IS NULL AND expiresAt>?',now(),c.id,hash,now()).changes) fail('authorization_expired',409)
      clearTimeout(pending.timer)
      flow.delete(c.id)
      try {
        await single(c,async()=>{
          const token=await exchange(c,{grant_type:'authorization_code',code,code_verifier:pending.verifier,redirect_uri:pending.redirectUri,resource:c.transport})
          await catalog(c,token)
        })
        audit(c,'authorize','ok')
        return {}
      } catch(e) {
        if (!closed && all('SELECT 1 FROM connectors WHERE id=? AND revision=?',c.id,c.revision).length) {
          stop(c.id)
          const reason=e.message==='connector_timeout'?'connector_timeout':'reconnect_required'
          run("UPDATE connectors SET status='error',lastError=?,revision=revision+1 WHERE id=?",reason,c.id)
          audit(c,'authorize',reason)
        }
        throw e
      } finally {
        if (!closed) run('DELETE FROM connector_oauth_states WHERE stateHash=?',hash)
      }
    },
    async requestApproval({connectorId,tool,args},scope) {
      const c=get(connectorId,scope)
      const descriptor=toolFor(c,tool)
      if (!args || typeof args!=='object'||Array.isArray(args)) fail('invalid_args')
      const json=JSON.stringify(args)
      if (Buffer.byteLength(json)>65536) fail('args_too_large')
      if (descriptor.readOnly) return invoke(c,tool,args)
      const id=randomUUID()
      run("INSERT INTO connector_approvals VALUES(?,?,?,?,?,'pending',?,?,NULL,?)",id,c.id,tool,digest(json),json,scope,now(),c.revision)
      audit(c,'proposal','pending',tool)
      return {approvalId:id}
    },
    callApproved({connectorId,approvalId,tool,argsDigest},scope,reject=false) {
      const c=get(connectorId,scope)
      const a=all("SELECT * FROM connector_approvals WHERE id=? AND createdBy=? AND connectorId=? AND status='pending'",approvalId,scope,c.id)[0]
      if (!a || a.tool!==tool || a.revision!==c.revision || a.argsDigest!==argsDigest || digest(a.argsJson)!==argsDigest) {
        audit(c,'approval','blocked')
        fail('approval_mismatch',409)
      }
      toolFor(c,tool)
      if (!run("UPDATE connector_approvals SET status=?,consumedAt=?,argsJson=NULL WHERE id=? AND status='pending' AND argsDigest=? AND revision=?",
        reject?'rejected':'consumed',now(),approvalId,argsDigest,c.revision).changes) fail('approval_used',409)
      audit(c,'approval',reject?'rejected':'approved',tool)
      return reject?{}:invoke(c,tool,JSON.parse(a.argsJson))
    },
    async close() {
      closed=true
      for (const id of controllers.keys()) stop(id)
      await Promise.allSettled(flights.values())
      db.close()
    }
  }
}

export function mountConnectorRoutes(ctx,{service,team,access}) {
  async function authorize(request,write) {
    const identity=await access.authorizeRequest(request,{enrolledMfa:write})
    const org=team.config()?.organizationId
    if (!identity.ok || !identity.authenticated || !identity.principalId || team.verify(request) ||
      !(org?identity.teamRole:identity.localOwner)) fail('connector_access_denied',403)
    return JSON.stringify([org||null,identity.principalId])
  }
  mountRegistry(ctx,'connectors',authorize,{list:service.list,detail:service.detail,audit:service.audit},{
    register:service.register,authorize:service.beginAuthorize,cancel:service.cancel,callback:service.completeAuthorize,
    remove:service.remove,call:service.requestApproval,approve:service.callApproved,reject:(b,s)=>service.callApproved(b,s,true)
  })
  ctx.effect(()=>()=>service.close())
}
