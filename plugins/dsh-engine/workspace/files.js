/**
 * P11-W05 案卷文件整理与安全边界（workspace 唯一文件操作 owner）。
 *
 * 复用 upstream/workspace-sync 原物件：localfs/pathnorm 的受控根解析、三道防线、两段式 plan/execute
 * 与 state_digest 指纹；本文件只做薄 P 桥：
 *  - registerFiles(ctx, deps)：注册 plan/execute/writeText/editText 模型工具与
 *    /api/juscite-workspace/file-actions/*（经 case-actions.js 共用会话授权），
 *    并挂 /file-digest 显式摘要路由。
 *  - 案卷根只能由用户会话按 caseId 绑定（root_token），不收模型给的绝对根；
 *    模型工具只收 case_id，内部经 readWorkspacePath 同源边界（A0550/P14-W05 已落地）。
 *  - 原件（材料登记表里的路径）只读：writeText/editText 覆盖原件返回 original_readonly。
 *  - editText 缺省只出 diff 不写盘；apply:true 用版本（mtime/size/sha256）比较，变化 409；
 *    重复/重叠 oldText 拒绝；原子 rename 落盘；一次性 previewToken 只生成一份派生版本。
 *  - plan 指纹动作名+归一清单（NFC 名/size/mtime 排序）；execute 必须带 GUI 确认卡一次性
 *    confirmToken；模型传 skip 无效，只有批准卡明确 unchecked 才可跳过 state 复核。
 *  - 同步（A0926）：显式 configure 才启用，upstream/workspace-sync/sync.js 走每个真实请求前的
 *    出站授权与受控运输；默认停用不外发。
 */
import {basename,dirname,join,resolve} from 'node:path'
import {createHash,randomBytes} from 'node:crypto'
import {createRequire} from 'node:module'
import {existsSync,lstatSync,mkdirSync,readFileSync,readdirSync,renameSync,writeFileSync} from 'node:fs'
import {mkdir,open,readFile,rename,rm,stat,unlink,writeFile} from 'node:fs/promises'
import {DatabaseSync} from 'node:sqlite'
import {defineTool} from '@deepseek-ai/dsh-tools'
import {mountCaseActions} from './case-actions.js'

const require=createRequire(import.meta.url)
const pathnorm=require('./upstream/workspace-sync/pathnorm.js')
const localfs=require('./upstream/workspace-sync/localfs.js')
const {WorkspaceSync}=require('./upstream/workspace-sync/sync.js')
const {SyncStore}=require('./upstream/workspace-sync/syncstore.js')
const wsfetch=require('./upstream/workspace-sync/wsfetch.js')

const MODE_NEW=pathnorm.MODE_NEW
const MODE_EXISTING=pathnorm.MODE_EXISTING
const CHUNK=1024*1024
const TTL=900000

export {MODE_NEW,MODE_EXISTING,pathnorm,localfs}
export const {splitLocal,resolveInRoot,realpathGuard}=localfs
/** P13-W11（K0006）：与 upstream/workspace-sync/localfs.js 同形的 PathRejected 构造（上游未导出）。 */
export function pathnormReject(reason){
  const e=new Error(reason)
  e.name='PathRejected'
  e.reason=reason
  return e
}
/** P13-W11（K0227）：判定目录移动是否无环（禁止移入自身或自身后代）。 */
export function folderMoveIsAcyclic(fromRel,toRel){
  const norm=(v)=>pathnorm.nfc(String(v??'').replace(/\\/g,'/').replace(/^\/+|\/+$/g,'')).toLowerCase()
  const from=norm(fromRel),to=norm(toRel)
  if(!from||!to)return false
  return to!==from&&!to.startsWith(`${from}/`)
}
export function newRelpath(rel){return pathnorm.normRelpath(rel,MODE_NEW)}
export function existingRelpath(rel){return pathnorm.normRelpath(rel,MODE_EXISTING)}
/** 模型产出路径/新造名的双模式包装：新造走 MODE_NEW（严格），读已有文件走 MODE_EXISTING（仅安全类）。 */
export const pathGuard={MODE_NEW,MODE_EXISTING,normRelpath:pathnorm.normRelpath,checkSegment:pathnorm.checkSegment,extOf:pathnorm.extOf,sameRelpath:pathnorm.sameRelpath,nfc:pathnorm.nfc,winTrim:pathnorm.winTrim,newRelpath,existingRelpath}

function fileError(code,message,status=422,extra={}){return Object.assign(new Error(message),{code,workspaceStatus:status,...extra})}
function sha256(buf){return createHash('sha256').update(buf).digest('hex')}

/**
 * 显式流式 sha256：固定 1MiB 缓冲按偏移读写，不全读内存；读前后核同一文件
 * size/mtime/dev/ino，变化或读不够 throw changed_during_read。
 */
export async function streamSha256(abs,{signal}={}){
  const handle=await open(abs,'r')
  try{
    const before=await handle.stat()
    if(!before.isFile())throw fileError('not_a_file','目标不是普通文件',422)
    const hash=createHash('sha256')
    const buf=Buffer.allocUnsafe(CHUNK)
    let pos=0
    for(;;){
      if(signal?.aborted)throw Object.assign(new Error('已取消'),{code:'cancelled'})
      const len=Math.min(CHUNK,before.size-pos)
      if(len<=0)break
      const {bytesRead}=await handle.read(buf,0,len,pos)
      if(bytesRead<=0)break
      hash.update(buf.subarray(0,bytesRead))
      pos+=bytesRead
      if(pos>=before.size)break
    }
    const after=await handle.stat()
    const pathStat=await stat(abs).catch(()=>null)
    if(pos!==before.size||after.size!==before.size||Math.round(after.mtimeMs)!==Math.round(before.mtimeMs)||
       !pathStat||pathStat.size!==before.size||Math.round(pathStat.mtimeMs)!==Math.round(before.mtimeMs)||
       pathStat.dev!==before.dev||pathStat.ino!==before.ino){
      throw Object.assign(new Error('读取期间文件发生变化，不能把拼接字节当作某一固定版本'),{code:'changed_during_read'})
    }
    return {sha256:hash.digest('hex'),size:before.size,mtimeMs:before.mtimeMs}
  }finally{await handle.close()}
}

function relOf(root,abs){return abs.slice(resolve(root).length+1).split('\\').join('/')}
function normKey(rel){return pathnorm.nfc(String(rel).replace(/\\/g,'/').replace(/^\.\//,'')).toLowerCase()}

/* ── P07-W11（K0008/U0020/K0023）物理防护、文件库关联与更新诊断 ── */
const MAX_SUFFIX_ATTEMPTS=20
function suffixName(rel,n){
  const slash=rel.lastIndexOf('/'),dir=slash>=0?rel.slice(0,slash+1):'',name=rel.slice(slash+1)
  const dot=name.lastIndexOf('.')
  return dot>0?`${dir}${name.slice(0,dot)} (${n})${name.slice(dot)}`:`${dir}${name} (${n})`
}
function pathExists(abs){try{lstatSync(abs);return true}catch{return false}}
function absOf(root,rel){return join(root,String(rel).split('/').join('\\'))}
/** localfs 拒绝理由 → 具名错误码（不静默；结果清单逐项可见）。 */
function skipCode(why){
  const text=String(why??'')
  if(text.includes('EBUSY')||text.includes('EPERM')||text.includes('EACCES')||text.includes('busy')||text.includes('正在使用'))return 'file_occupied'
  if(text.includes('目标已经存在')||text.includes('目标已存在')||text.includes('同名的文件'))return 'file_target_conflict'
  if(text.includes('符号链接')||text.includes('快捷方式')||text.includes('软链'))return 'symlink_skipped'
  if(text.includes('跨卷')||text.includes('不同的磁盘'))return 'cross_volume'
  if(text.includes('inode')||text.includes('报不出'))return 'inode_unreliable'
  if(text.includes('自己里面')||text.includes('一层层复制自己'))return 'self_copy'
  if(text.includes('源路径不存在'))return 'source_missing'
  if(text.includes('同一条路径')||text.includes('同一个文件')||text.includes('同一对象'))return 'same_object'
  return 'plan_rejected'
}
function enrichList(list){return (list??[]).map(row=>({...row,code:row.code??skipCode(row.why)}))}
function normalizeRelForLibrary(rel){
  try{return pathnorm.normRelpath(rel,pathnorm.MODE_EXISTING)}catch{return String(rel??'').replace(/\\/g,'/').replace(/^\.\//,'')}
}

function makeDiff(before,after,rel){
  const a=before.split(/\r?\n/),b=after.split(/\r?\n/)
  let p=0
  while(p<a.length&&p<b.length&&a[p]===b[p])p++
  let s=0
  while(s<a.length-p&&s<b.length-p&&a[a.length-1-s]===b[b.length-1-s])s++
  const lines=['--- a/'+rel,'+++ b/'+rel,`@@ -${p+1},${a.length-p-s} +${p+1},${b.length-p-s} @@`]
  for(let i=p;i<a.length-s;i++)lines.push('-'+a[i])
  for(let i=p;i<b.length-s;i++)lines.push('+'+b[i])
  return {text:lines.join('\n'),added:b.length-p-s,removed:a.length-p-s}
}

export function createFilesService({dataDir,readWorkspacePath,materialJobs,batch,keychain,assertOutbound,fetchImpl,localfsDeps}={}){
  if(typeof readWorkspacePath!=='function')throw fileError('files_dependency_missing','案卷根解析未接线',500)
  const rootTokens=new Map(),plans=new Map(),confirms=new Map(),runs=new Map(),activeRoots=new Map(),edits=new Map()
  const actionsDir=dataDir?join(dataDir,'workspace-data','file-actions'):null
  const syncDir=dataDir?join(dataDir,'workspace-data','sync'):null
  const materialManifestDir=dataDir?join(dataDir,'workspace-data','material-jobs','cases'):null
  const localDeps=localfsDeps&&typeof localfsDeps==='object'?localfsDeps:{}

  /* ── K0023 文件库关联（同 P workspace-data SQLite）：file_id/doc_id/source_id/current_path/deleted_at ── */
  let libraryDb=null
  if(dataDir){
    try{
      const libraryPath=join(dataDir,'workspace-data','file-library.sqlite')
      mkdirSync(dirname(libraryPath),{recursive:true})
      libraryDb=new DatabaseSync(libraryPath)
      libraryDb.exec(`PRAGMA busy_timeout=3000;
        CREATE TABLE IF NOT EXISTS file_library(
          file_id TEXT PRIMARY KEY, case_id TEXT NOT NULL, doc_id TEXT, source_id TEXT,
          current_path TEXT NOT NULL, deleted_at INTEGER, updated_at INTEGER NOT NULL,
          cloud_status TEXT NOT NULL DEFAULT 'local', cloud_receipt TEXT);
        CREATE INDEX IF NOT EXISTS idx_file_library_case_path ON file_library(case_id,current_path);
        CREATE INDEX IF NOT EXISTS idx_file_library_case_doc ON file_library(case_id,doc_id);
        CREATE INDEX IF NOT EXISTS idx_file_library_case_source ON file_library(case_id,source_id);
        CREATE TABLE IF NOT EXISTS update_diagnostics(
          id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL, stage TEXT NOT NULL,
          message TEXT, source TEXT NOT NULL DEFAULT 'updater', created_at INTEGER NOT NULL);`)
    }catch{libraryDb=null}
  }
  const libraryRow=r=>r?{fileId:r.file_id,caseId:r.case_id,docId:r.doc_id??null,sourceId:r.source_id??null,currentPath:r.current_path,
    deletedAt:r.deleted_at??null,updatedAt:r.updated_at,cloudStatus:r.cloud_status??'local',
    cloudReceipt:r.cloud_receipt?JSON.parse(r.cloud_receipt):null}:null
  const requireLibrary=()=>{if(!libraryDb)throw fileError('file_library_unavailable','文件库关联表未配置（dataDir 缺失）',503);return libraryDb}
  function registerFileLink(caseId,input={}){
    const db=requireLibrary()
    caseId=String(caseId??input.caseId??'').trim()
    if(!caseId)throw fileError('case_required','缺少案件 id',400)
    const currentPath=normalizeRelForLibrary(input.path??input.currentPath??input.current_path??'')
    if(!currentPath)throw fileError('path_required','缺少文件路径',400)
    const docId=input.docId??input.doc_id??null
    const sourceId=input.sourceId??input.source_id??docId??null
    const fileId=String(input.fileId??input.file_id??('file-'+sha256(Buffer.from([caseId,docId??'',sourceId??'',currentPath].join('|'))).slice(0,16)))
    const existing=libraryRow(db.prepare('SELECT * FROM file_library WHERE file_id=?').get(fileId))
    if(existing&&existing.caseId!==caseId)throw fileError('file_library_scope_mismatch','文件 ID 属于另一案件，不能跨案改绑',409)
    const now=Date.now()
    if(existing)db.prepare('UPDATE file_library SET doc_id=?,source_id=?,current_path=?,deleted_at=NULL,updated_at=? WHERE file_id=?').run(docId,sourceId,currentPath,now,fileId)
    else db.prepare('INSERT INTO file_library(file_id,case_id,doc_id,source_id,current_path,deleted_at,updated_at) VALUES(?,?,?,?,?,NULL,?)').run(fileId,caseId,docId,sourceId,currentPath,now)
    return {ok:true,link:libraryRow(db.prepare('SELECT * FROM file_library WHERE file_id=?').get(fileId))}
  }
  function listFileLinks(caseId,{includeDeleted=false}={}){
    const db=requireLibrary()
    const rows=db.prepare('SELECT * FROM file_library WHERE case_id=? ORDER BY updated_at DESC,file_id').all(String(caseId??''))
    return {links:rows.map(libraryRow).filter(row=>includeDeleted||row.deletedAt===null)}
  }
  function resolveFileLink(caseId,query={}){
    const db=requireLibrary()
    const key=(a,b)=>query[a]??query[b]
    let row=null
    if(key('fileId','file_id'))row=db.prepare('SELECT * FROM file_library WHERE case_id=? AND file_id=?').get(String(caseId??''),String(key('fileId','file_id')))
    else if(key('docId','doc_id'))row=db.prepare('SELECT * FROM file_library WHERE case_id=? AND doc_id=? ORDER BY updated_at DESC').get(String(caseId??''),String(key('docId','doc_id')))
    else if(key('sourceId','source_id'))row=db.prepare('SELECT * FROM file_library WHERE case_id=? AND source_id=? ORDER BY updated_at DESC').get(String(caseId??''),String(key('sourceId','source_id')))
    const link=libraryRow(row)
    if(!link)return {found:false,state:'missing',code:'file_library_missing'}
    if(link.deletedAt!==null)return {found:true,state:'deleted',code:'file_deleted',link}
    let abs=null,exists=false
    try{const found=readWorkspacePath(String(caseId??''));abs=absOf(found.root,link.currentPath);exists=existsSync(abs)}catch{exists=false}
    return {found:true,state:exists?'available':'file_missing',...(exists?{abs}:{code:'file_missing'}),link,currentPath:link.currentPath,
      cloudStatus:link.cloudStatus,note:link.cloudStatus==='synced'?'云端回执仅作状态显示，不替代本地材料本体':'未完成上传前不显示同步完成'}
  }
  function recordCloudReceipt(caseId,fileId,receipt={}){
    const db=requireLibrary()
    const row=db.prepare('SELECT * FROM file_library WHERE case_id=? AND file_id=?').get(String(caseId??''),String(fileId??''))
    if(!row)throw fileError('file_library_missing','找不到该文件关联',404)
    const completed=receipt?.completed===true||receipt?.ok===true||receipt?.status==='completed'
    const status=completed?'synced':(receipt?.status==='pending'?'pending':'local')
    db.prepare('UPDATE file_library SET cloud_status=?,cloud_receipt=?,updated_at=? WHERE case_id=? AND file_id=?')
      .run(status,JSON.stringify(receipt??{}),Date.now(),String(caseId??''),String(fileId??''))
    return {ok:true,cloudStatus:status,link:libraryRow(db.prepare('SELECT * FROM file_library WHERE file_id=?').get(String(fileId??'')))}
  }
  function updateLibraryPath(caseId,fromRel,toRel){
    if(!libraryDb)return 0
    const from=normalizeRelForLibrary(fromRel),to=normalizeRelForLibrary(toRel),now=Date.now()
    if(!from||!to)return 0
    let n=0
    for(const row of libraryDb.prepare('SELECT file_id,current_path FROM file_library WHERE case_id=? AND deleted_at IS NULL').all(caseId)){
      if(row.current_path===from||row.current_path.startsWith(from+'/')){
        libraryDb.prepare('UPDATE file_library SET current_path=?,updated_at=? WHERE file_id=?').run(to+row.current_path.slice(from.length),now,row.file_id)
        n+=1
      }
    }
    return n
  }
  function markLibraryDeleted(caseId,relPath){
    if(!libraryDb)return 0
    const target=normalizeRelForLibrary(relPath),now=Date.now()
    let n=0
    for(const row of libraryDb.prepare('SELECT file_id,current_path FROM file_library WHERE case_id=? AND deleted_at IS NULL').all(caseId)){
      if(row.current_path===target||row.current_path.startsWith(target+'/')){
        libraryDb.prepare('UPDATE file_library SET deleted_at=?,updated_at=? WHERE file_id=?').run(now,now,row.file_id)
        n+=1
      }
    }
    return n
  }
  /** U0020/A0808：更新失败回写诊断事件（失败码/阶段），供 P07-W10 更新诊断展示；不建第二更新器、不清业务。 */
  function recordUpdateDiagnostic(event={}){
    const db=requireLibrary()
    const code=String(event.code??event.failureCode??'update_failed')
    const stage=String(event.stage??'unknown')
    const message=typeof event.message==='string'?event.message.slice(0,2000):null
    const source=typeof event.source==='string'&&event.source?event.source:'updater'
    const createdAt=Date.now()
    const info=db.prepare('INSERT INTO update_diagnostics(code,stage,message,source,created_at) VALUES(?,?,?,?,?)').run(code,stage,message,source,createdAt)
    return {id:Number(info.lastInsertRowid),code,stage,message,source,createdAt}
  }
  function listUpdateDiagnostics(limit=50){
    if(!libraryDb)return []
    return libraryDb.prepare('SELECT id,code,stage,message,source,created_at AS createdAt FROM update_diagnostics ORDER BY id DESC LIMIT ?').all(Math.min(Math.max(Number(limit)||50,1),200))
  }
  function normalizeRunResult(result){
    if(!result||typeof result!=='object')return result
    result.skipped=enrichList(result.skipped)
    result.failed=enrichList(result.failed)
    result.cancelled=enrichList(result.cancelled)
    if(result.ok===true&&((result.failed?.length??0)>0||(result.cancelled?.length??0)>0)){
      result.ok=false
      result.partial=true
      result.code=result.code||((result.cancelled?.length??0)>0?'cancelled':'partial_failure')
      result.error=result.error||result.text||'部分条目失败或未执行，本批未全部成功；已完成项见 done（不报全批成功）'
    }
    if(result.ok===false&&!result.error)result.error=result.text||'整理未完成'
    return result
  }
  const cleanup=()=>{
    const now=Date.now()
    for(const map of [rootTokens,plans,confirms,edits])for(const [k,v] of map){if((v.expires??v.until??0)<=now&&!(v.active))map.delete(k)}
  }

  /* ── 原件登记表：材料作业登记路径（jobs items + manifest materials） ── */
  function originalSet(caseId){
    const set=new Set()
    try{
      const {jobs=[]}=materialJobs?.list?.(caseId)??{}
      for(const job of jobs)for(const item of job.items??[])if(typeof item.path==='string'&&item.path.trim())set.add(normKey(item.path))
    }catch{/* 登记表不可读按空表（不冒充有原件） */}
    try{
      const manifest=JSON.parse(readFileSync(join(materialManifestDir,Buffer.from(String(caseId),'utf8').toString('hex')+'.json'),'utf8'))
      for(const row of Object.values(manifest.materials??{}))if(typeof row?.path==='string'&&row.path.trim())set.add(normKey(row.path))
    }catch{/* 无 manifest */}
    return set
  }
  const isOriginal=(caseId,rel)=>originalSet(caseId).has(normKey(rel))

  function bindRoot(caseId,actor){
    if(typeof caseId!=='string'||!caseId.trim())throw fileError('case_required','缺少案件 id',400)
    const found=readWorkspacePath(caseId)
    const token=randomBytes(16).toString('hex')
    rootTokens.set(token,{key:actor.key,caseId:found.caseId,root:found.root,rootName:basename(found.root),expires:Date.now()+TTL})
    return {rootToken:token,caseId:found.caseId,rootName:basename(found.root)}
  }
  function requireRoot(rootToken,actor){
    const row=rootTokens.get(String(rootToken??''))
    if(!row||row.expires<=Date.now()||!actor||row.key!==actor.key)throw fileError('root_token_invalid','案卷根绑定无效或已过期，请重新绑定',403)
    let found
    try{found=readWorkspacePath(row.caseId)}catch(e){throw fileError('root_unavailable',e.message,e.workspaceStatus||404)}
    if(resolve(found.root)!==resolve(row.root))throw fileError('root_changed','案卷根已变化，请重新绑定',409)
    return {key:row.key,caseId:row.caseId,root:row.root,rootName:row.rootName}
  }
  function bindingForCase(caseId){
    if(typeof caseId!=='string'||!caseId.trim())throw fileError('case_required','缺少案件 id',400)
    const found=readWorkspacePath(caseId)
    return {key:null,caseId:found.caseId,root:found.root,rootName:basename(found.root)}
  }

  async function planWith(bound,key,q){
    cleanup()
    const rawAction=String(q?.action??'').replace(/^fs\./,'').toLowerCase()==='rename'?'move':String(q?.action??'').replace(/^fs\./,'').toLowerCase()
    const sourceEntries=Array.isArray(q?.entries)?q.entries:[]
    const extraSkipped=[],renamedTargets=[],sameObjects=[]
    let rawEntries=sourceEntries
    if(rawAction==='move'||rawAction==='copy'){
      rawEntries=[]
      for(const raw of sourceEntries){
        let fromRel=null,toRel=null
        try{fromRel=pathnorm.normRelpath(raw?.path,pathnorm.MODE_EXISTING)}catch{}
        try{toRel=pathnorm.normRelpath(raw?.to,pathnorm.MODE_NEW)}catch{}
        if(!fromRel||!toRel){rawEntries.push(raw);continue}
        const fromAbs=absOf(bound.root,fromRel),toAbs=absOf(bound.root,toRel)
        let fromStat=null
        try{fromStat=lstatSync(fromAbs)}catch{}
        if(!fromStat){rawEntries.push(raw);continue}
        if(fromStat.isDirectory()&&(toRel.toLowerCase()===fromRel.toLowerCase()||toRel.toLowerCase().startsWith(fromRel.toLowerCase()+'/'))){
          rawEntries.push(raw);continue // 目录自复制：交 localfs 具名跳过
        }
        if(pathExists(toAbs)){
          const id=localfs.sameFile(fromAbs,toAbs)
          if(id){
            // 同 inode/硬链按同一对象处理：同一路径跳过；仅大小写/Unicode 改名走 caseRename；异名硬链不覆盖不重复搬
            if(pathnorm.sameRelpath(fromRel,toRel)){
              extraSkipped.push({name:`${fromRel} → ${toRel}`,why:'源和目标是同一对象（同一条路径）',code:'same_object'});continue
            }
            if(fromRel.toLowerCase()===toRel.toLowerCase()){
              sameObjects.push({path:fromRel,to:toRel,kind:'case_rename'})
              rawEntries.push({...raw,path:fromRel,to:toRel});continue
            }
            extraSkipped.push({name:`${fromRel} → ${toRel}`,why:'源和目标是同一对象（硬链/同 inode 指向同一文件），不覆盖也不重复搬移',code:'same_object'});continue
          }
          // K0008：同名目标一律不覆盖——先加序号后缀改名；仍冲突（后缀耗尽）则具名 file_target_conflict
          let picked=null
          for(let n=1;n<=MAX_SUFFIX_ATTEMPTS;n++){
            let candidate=null
            try{candidate=pathnorm.normRelpath(suffixName(toRel,n),pathnorm.MODE_NEW)}catch{continue}
            if(!candidate)continue
            if(!pathExists(absOf(bound.root,candidate))){picked={...raw,path:fromRel,to:candidate};renamedTargets.push({from:toRel,to:candidate});break}
          }
          if(!picked)throw fileError('file_target_conflict',`目标已存在且加序号后缀 ${MAX_SUFFIX_ATTEMPTS} 次仍冲突（不覆盖）：${toRel}`,409,{path:toRel,attempts:MAX_SUFFIX_ATTEMPTS})
          rawEntries.push(picked);continue
        }
        rawEntries.push({...raw,path:fromRel,to:toRel})
      }
    }
    let result
    if((rawAction==='move'||rawAction==='copy')&&sourceEntries.length>0&&rawEntries.length===0){
      // 全部条目均为同一对象/已被适配层具名跳过：不再送 localfs（空清单会被它判为没给条目）
      result={ok:true,action:rawAction,planned:0,entries:[],skipped:[],has_dir:false,bytes:0,cross_volume:false,reversible:'none',
        state_digest:localfs.stateDigest(rawAction,[],[{path:bound.root}],localDeps),entry_digests:[],dropped:0,truncated:false,
        text:'预演：共 '+sourceEntries.length+' 项，0 项可执行（均为同一对象/已被跳过，见做不了的清单）。'}
    }else{
      result=await localfs.opPlan({action:q?.action,entries:rawEntries},[{path:bound.root}],localDeps)
      if(!result.ok)throw fileError('plan_rejected',result.error||'预演失败',422)
    }
    const planToken=randomBytes(16).toString('hex')
    plans.set(planToken,{key:key??null,caseId:bound.caseId,root:bound.root,action:result.action,entries:result.entries,
      state_digest:result.state_digest,entry_digests:result.entry_digests,confirmed:false,unchecked:false,confirmToken:null,used:false,expires:Date.now()+TTL})
    const {ok,planned,entries,has_dir,bytes,cross_volume,reversible,state_digest,entry_digests,dropped,truncated,text,action}=result
    const skipped=[...(result.skipped??[]),...extraSkipped].map(row=>({...row,code:row.code??skipCode(row.why)}))
    const baseNotice=truncated?'目录体积统计到遍历上限，上面大小是下限。':'预演仅只读核对清单与指纹，未写盘。'
    const notice=baseNotice+' 指纹只覆盖条目级路径/size/mtime，不是整树内容摘要，不据单个 digest 声称整树内容不变。'
    return {ok,action,planned,entries,skipped,has_dir,bytes,cross_volume,reversible,state_digest,entry_digests,dropped,truncated,text,planToken,
      renamedTargets,sameObjects,digest_scope:'entry_metadata_only',notice}
  }
  function confirmPlan(bound,key,q){
    cleanup()
    const plan=plans.get(String(q?.plan_token??q?.planToken??''))
    if(!plan||plan.expires<=Date.now())throw fileError('plan_required','请先只读预演生成清单再确认',409)
    if(plan.caseId!==bound?.caseId||resolve(plan.root)!==resolve(bound.root))throw fileError('plan_scope_mismatch','预演清单不属于当前案卷根',409)
    if(plan.used)throw fileError('plan_used','该预演清单已执行过，请重新预演',409)
    if(plan.confirmed)throw fileError('plan_already_confirmed','本次预演已发放过确认，请勿重复发放',409)
    plan.confirmed=true
    plan.unchecked=q?.unchecked===true||q?.skip===true
    const token=randomBytes(16).toString('hex')
    plan.confirmToken=token
    confirms.set(token,plan)
    return {confirmToken:token,unchecked:plan.unchecked,action:plan.action,planned:plan.entries.length,stateDigest:plan.state_digest,
      text:plan.unchecked?'批准卡已明确 unchecked：允许跳过 state 复核（已记录）。':'已发放一次性确认；执行时复核 state_digest。'}
  }

  function persistRun(record){
    if(!actionsDir)return
    try{
      const dir=join(actionsDir,record.id);mkdirSync(dir,{recursive:true})
      const path=join(dir,'job.json')
      writeFileSync(path+'.tmp',JSON.stringify(record,null,2),{mode:0o600})
      renameSync(path+'.tmp',path)
    }catch{/* 状态落盘失败如实保留内存态，不伪成功 */}
  }
  function loadRun(id,caseId){
    const live=runs.get(id)
    if(live)return live.record
    if(!actionsDir||!/^[a-f0-9]{8,32}$/.test(String(id)))return null
    try{
      const row=JSON.parse(readFileSync(join(actionsDir,id,'job.json'),'utf8'))
      if(row?.id===id&&row.caseId===caseId)return row
    }catch{/* 无记录 */}
    return null
  }
  function listRuns(caseId){
    if(!actionsDir||!existsSync(actionsDir))return []
    const out=[]
    let names=[]
    try{names=readdirSync(actionsDir)}catch{names=[]}
    for(const name of names){const row=loadRun(name,caseId);if(row)out.push(row)}
    return out.sort((a,b)=>String(b.startedAt).localeCompare(String(a.startedAt))).slice(0,30)
  }

  const OPS={move:'opMove',copy:'opCopy',mkdir:'opMkdir',trash:'opTrash'}
  function startRun(bound,plan,key,q){
    if(!plan.confirmed||!plan.confirmToken)throw fileError('plan_confirm_required','须先由批准卡确认预演清单',409)
    const confirmToken=String(q?.confirm_token??q?.confirmToken??'')
    if(!confirmToken||confirms.get(confirmToken)!==plan||plan.confirmToken!==confirmToken)throw fileError('confirm_token_required','缺少批准卡一次性确认令牌（execute 必须带 GUI 确认卡发放的 token）',403)
    if(q?.skip===true&&plan.unchecked!==true)throw fileError('skip_not_approved','模型 skip 无效：批准卡未明确 unchecked，仍须 state_digest 复核',409)
    if(plan.used)throw fileError('plan_used','该预演清单已执行过，请重新预演',409)
    if(plan.expires<=Date.now())throw fileError('plan_expired','预演清单已过期，请重新预演',409)
    const rootKey=resolve(bound.root)
    if(activeRoots.has(rootKey))throw fileError('file_action_busy','同一案卷根已有一批整理在执行，请等待或取消后再试',409)
    plan.used=true;confirms.delete(confirmToken)
    const runId=randomBytes(12).toString('hex')
    const controller=new AbortController()
    const record={id:runId,caseId:bound.caseId,action:plan.action,status:'running',unchecked:plan.unchecked===true,
      entries:plan.entries,createdAt:new Date().toISOString(),finishedAt:null,result:null,error:undefined,code:undefined}
    const run={record,controller,root:rootKey,active:true,done:null}
    runs.set(runId,run);activeRoots.set(rootKey,runId);persistRun(record)
    const opName=OPS[plan.action]
    const payload={entries:plan.entries,...(plan.unchecked===true?{state_digest:localfs.DIGEST_SKIP}:{state_digest:plan.state_digest,entry_digests:plan.entry_digests})}
    const rawTimeout=Number(q?.item_timeout_ms??q?.itemTimeoutMs)
    const deps={...localDeps,signal:controller.signal,...(Number.isFinite(rawTimeout)&&rawTimeout>0&&rawTimeout<=600000?{itemTimeoutMs:rawTimeout}:{})}
    run.done=(async()=>{
      try{
        const result=normalizeRunResult((plan.entries??[]).length===0
          ?{ok:true,text:'预演清单没有可执行条目（全部已跳过）',done:[],failed:[],skipped:[],cancelled:[],undo:[]}
          :await localfs[opName](payload,[{path:bound.root}],deps))
        if(result.stopped||controller.signal.aborted){
          const code=result.code||(controller.signal.aborted?'cancelled':undefined)
          record.status=code==='item_timeout'?'failed':'cancelled'
          record.code=code
          record.error=result.error||'已取消'
        }else{
          record.status=result.ok?'completed':'failed'
          record.code=result.code
          record.error=result.ok?undefined:(result.error||result.text)
        }
        record.result=result
        // K0023：rename/move 后按路径更新关联表 current_path；删除（trash）只标 deleted_at，不物理清除关联
        if(plan.action==='move'){
          for(const e of plan.entries??[])if(e.to&&existsSync(absOf(bound.root,e.to)))record.libraryUpdated=[...(record.libraryUpdated??[]),updateLibraryPath(bound.caseId,e.path,e.to)]
        }else if(plan.action==='trash'){
          for(const e of plan.entries??[])if(e.path&&!pathExists(absOf(bound.root,e.path)))record.libraryUpdated=[...(record.libraryUpdated??[]),markLibraryDeleted(bound.caseId,e.path)]
        }
      }catch(e){
        record.status=controller.signal.aborted?'cancelled':'failed'
        record.error=e?.message||String(e)
        record.code=e?.code
      }finally{
        record.finishedAt=new Date().toISOString()
        run.active=false
        if(activeRoots.get(rootKey)===runId)activeRoots.delete(rootKey)
        persistRun(record)
      }
    })()
    void run.done
    return {runId,status:'running',action:plan.action,unchecked:plan.unchecked===true,planToken:q?.plan_token??q?.planToken??null}
  }
  function executePlan(bound,key,q){
    const plan=plans.get(String(q?.plan_token??q?.planToken??''))
    if(!plan||plan.expires<=Date.now())throw fileError('plan_required','请先只读预演生成清单再执行',409)
    if(plan.caseId!==bound.caseId||resolve(plan.root)!==resolve(bound.root))throw fileError('plan_scope_mismatch','预演清单不属于当前案卷根',409)
    return startRun(bound,plan,key,q)
  }
  /** 模型工具执行：confirmToken 由 GUI 批准卡发放；模型自带 entries/state_digest 一律不采信，只用服务端存下的清单。 */
  function executeAsTool(caseId,args){
    const bound=bindingForCase(caseId)
    const plan=plans.get(String(args?.plan_token??args?.planToken??''))
    if(!plan||plan.expires<=Date.now())throw fileError('plan_required','请先只读预演生成清单再执行',409)
    if(plan.caseId!==bound.caseId)throw fileError('plan_scope_mismatch','预演清单不属于该案件',409)
    if(args?.skip===true&&plan.unchecked!==true)throw fileError('skip_not_approved','模型 skip 无效：批准卡未明确 unchecked，仍须 state_digest 复核',409)
    const confirmToken=String(args?.confirm_token??args?.confirmToken??'')
    if(!confirmToken||confirms.get(confirmToken)!==plan||plan.confirmToken!==confirmToken)throw fileError('confirm_token_required','execute 必须带 GUI 确认卡发放的一次性 confirm_token',403)
    if(args?.entries!==undefined||args?.state_digest!==undefined)throw fileError('server_plan_only','执行只认服务端预演清单；模型传入的 entries/state_digest 无效',400)
    return startRun(bound,plan,null,{...args,confirm_token:confirmToken,skip:false})
  }
  function statusRun(bound,q){
    cleanup()
    const id=q?.run_id??q?.runId
    if(id){
      const record=loadRun(String(id),bound.caseId)
      if(!record)throw fileError('run_not_found','找不到该整理任务',404)
      return {run:record,status:record.status}
    }
    return {runs:listRuns(bound.caseId)}
  }
  async function cancelRun(bound,q){
    const rootKey=resolve(bound.root)
    let run=runs.get(q?.run_id??q?.runId)||runs.get(activeRoots.get(rootKey))
    if(!run||!run.active){
      const record=loadRun(String(q?.run_id??''),bound.caseId)
      return {cancelled:false,run:record||null,status:record?.status||'not_running'}
    }
    run.controller.abort(Object.assign(new Error('用户取消'),{code:'cancelled'}))
    await run.done
    return {cancelled:true,run:run.record,status:run.record.status}
  }

  async function writeText(bound,key,q){
    let rel
    try{rel=pathnorm.normRelpath(q?.path,MODE_NEW)}catch(e){throw fileError('path_rejected',e.reason||e.message,422)}
    if(!rel)throw fileError('path_required','缺少文件路径',400)
    if(isOriginal(bound.caseId,rel))return {ok:false,code:'original_readonly',error:'original_readonly',hint:'另存副本',path:rel}
    const located=localfs.locate(rel,[{path:bound.root}],{},MODE_NEW)
    if(!located.ok)throw fileError('path_rejected',located.error,422)
    if(!located.rest)throw fileError('path_required','目标须是案卷根内的文件路径',400)
    const st=await stat(located.abs).catch(()=>null)
    if(st&&st.isDirectory())throw fileError('target_is_directory','目标路径是目录',409)
    if(st&&st.isFile()&&isOriginal(bound.caseId,rel))return {ok:false,code:'original_readonly',error:'original_readonly',hint:'另存副本',path:rel}
    if(typeof q?.text!=='string')throw fileError('text_required','请提供文本内容',400)
    const bytes=Buffer.from(q.text,'utf8')
    await mkdir(dirname(located.abs),{recursive:true})
    const tmp=join(dirname(located.abs),`.workspace-sync-tmp-write-${process.pid}-${randomBytes(4).toString('hex')}`)
    await writeFile(tmp,bytes,{flag:'wx',mode:0o600})
    try{await rename(tmp,located.abs)}catch(e){await unlink(tmp).catch(()=>{});throw e}
    return {ok:true,applied:true,path:rel,bytes:bytes.length,sha256:sha256(bytes)}
  }

  async function editText(bound,key,q){
    let rel
    try{rel=pathnorm.normRelpath(q?.path,MODE_EXISTING)}catch(e){throw fileError('path_rejected',e.reason||e.message,422)}
    if(!rel)throw fileError('path_required','缺少文件路径',400)
    if(isOriginal(bound.caseId,rel))return {ok:false,code:'original_readonly',error:'original_readonly',hint:'另存副本',path:rel}
    const located=localfs.locate(rel,[{path:bound.root}],{},MODE_EXISTING)
    if(!located.ok)throw fileError('path_rejected',located.error,422)
    const target=located.abs
    const st=await stat(target).catch(()=>null)
    if(!st||!st.isFile())throw fileError('file_not_found','文件不存在或不是普通文件',404)
    const oldText=q?.old_text??q?.oldText
    const newText=q?.new_text??q?.newText
    if(typeof oldText!=='string'||oldText.length===0)throw fileError('old_text_required','请提供要替换的原文 oldText',400)
    if(typeof newText!=='string')throw fileError('new_text_required','请提供替换后的 newText',400)
    let buf
    try{buf=await readFile(target)}catch(e){throw fileError('unreadable','文件不可读：'+(e.code||'error'),403)}
    let content
    try{content=new TextDecoder('utf-8',{fatal:true}).decode(buf)}catch{throw fileError('not_text','目标不是可读文本文件',400)}
    let count=0,first=-1
    for(let idx=content.indexOf(oldText);idx!==-1;idx=content.indexOf(oldText,idx+1)){count++;if(first<0)first=idx;if(count>1)break}
    if(count===0)throw fileError('old_text_not_found','原文 oldText 在文件中不存在',409)
    if(count>1)throw fileError('old_text_not_unique','oldText 在该文件出现多次或重叠，拒绝歧义替换（请提供唯一原文）',409)
    const newContent=content.slice(0,first)+newText+content.slice(first+oldText.length)
    const diff=makeDiff(content,newContent,rel)
    const beforeSha=sha256(buf),afterSha=sha256(Buffer.from(newContent,'utf8'))
    if(q?.apply!==true){
      cleanup()
      const previewToken=randomBytes(16).toString('hex')
      edits.set(previewToken,{key:key??null,caseId:bound.caseId,root:bound.root,rel,mtimeMs:st.mtimeMs,size:st.size,sha256:beforeSha,afterSha,expires:Date.now()+TTL,used:false})
      return {ok:true,dry_run:true,applied:false,path:rel,diff:diff.text,diffStats:{added:diff.added,removed:diff.removed},
        revision:{mtimeMs:st.mtimeMs,size:st.size,sha256:beforeSha},previewToken,note:'仅预览：文件字节未改变。apply:true 须带 previewToken 并在版本变化时重试。'}
    }
    if(isOriginal(bound.caseId,rel))return {ok:false,code:'original_readonly',error:'original_readonly',hint:'另存副本',path:rel}
    cleanup()
    let snap
    const previewToken=q?.preview_token??q?.previewToken
    if(previewToken){
      snap=edits.get(String(previewToken))
      if(!snap||snap.caseId!==bound.caseId||snap.rel!==rel||(snap.key!==null&&snap.key!==key))throw fileError('preview_token_invalid','预览令牌无效，请重新预览',409)
      if(snap.used)throw fileError('preview_token_used','该预览已应用过；同意后只生成一份派生版本，请重新预览',409)
      if(snap.expires<=Date.now())throw fileError('preview_token_expired','预览已过期，请重新预览',409)
    }else{
      const em=q?.expected_mtime_ms??q?.expectedMtimeMs,es=q?.expected_size??q?.expectedSize
      if(em===undefined||es===undefined)throw fileError('preview_required','请先预览并携带 previewToken（或 expected_mtime_ms/expected_size）',409)
      snap={mtimeMs:Number(em),size:Number(es),sha256:null,expires:Infinity,used:false}
    }
    const curSt=await stat(target).catch(()=>null)
    if(!curSt||!curSt.isFile()||Math.round(curSt.mtimeMs)!==Math.round(snap.mtimeMs)||curSt.size!==snap.size){
      throw fileError('edit_version_conflict','文件在预览后已变化（版本冲突 409），请重新预览',409)
    }
    if(snap.sha256){
      const cur=await readFile(target)
      if(sha256(cur)!==snap.sha256)throw fileError('edit_version_conflict','文件内容在预览后已变化（版本冲突 409），请重新预览',409)
    }
    const out=Buffer.from(newContent,'utf8')
    const tmp=join(dirname(target),`.workspace-sync-tmp-edit-${process.pid}-${randomBytes(4).toString('hex')}`)
    await writeFile(tmp,out,{flag:'wx',mode:0o600})
    try{await rename(tmp,target)}catch(e){await unlink(tmp).catch(()=>{});throw e}
    if(previewToken&&snap)snap.used=true
    const after=await stat(target)
    return {ok:true,dry_run:false,applied:true,path:rel,diff:diff.text,diffStats:{added:diff.added,removed:diff.removed},
      revision:{mtimeMs:after.mtimeMs,size:after.size,sha256:afterSha}}
  }

  /* ── 同步适配：显式 configure 才外发；每次请求过现出站闸（assertOutbound） ── */
  const syncConfigPath=syncDir?join(syncDir,'config.json'):null
  let syncRuntime=null
  let syncConfig=readSyncConfig()
  function readSyncConfig(){
    if(!syncConfigPath)return {active:null,profiles:{}}
    try{const j=JSON.parse(readFileSync(syncConfigPath,'utf8'));if(j&&typeof j==='object'&&j.profiles&&typeof j.profiles==='object')return {active:j.active??null,profiles:j.profiles}}catch{/* 缺失或损坏按空配置 */}
    return {active:null,profiles:{}}
  }
  function saveSyncConfig(){
    if(!syncConfigPath)return
    mkdirSync(syncDir,{recursive:true})
    writeFileSync(syncConfigPath+'.tmp',JSON.stringify(syncConfig,null,2),{mode:0o600})
    renameSync(syncConfigPath+'.tmp',syncConfigPath)
  }
  const gateHost=async(hostname)=>{
    if(typeof assertOutbound==='function'){await assertOutbound(hostname);return}
    throw fileError('outbound_gate_unavailable','出站授权闸未接线，拒绝外发',503)
  }
  const syncTransport={
    authorize:(hostname)=>gateHost(hostname),
    async fetch(url,init={}){
      const u=new URL(url)
      if(u.protocol!=='http:'&&u.protocol!=='https:')throw fileError('sync_url_rejected','同步仅允许 http/https 端点',400)
      await gateHost(u.hostname)
      const doFetch=fetchImpl||globalThis.fetch
      return doFetch(u,{...init,redirect:'error'})
    },
    async put(url,abs,size,contentType,onProgress,signal,opts={}){
      const u=new URL(url)
      if(u.protocol!=='http:'&&u.protocol!=='https:')throw fileError('sync_url_rejected','上传仅允许 http/https 端点',400)
      return wsfetch.putFile(url,abs,size,contentType,onProgress,signal,{ifMatch:opts.ifMatch,authorize:(hostname)=>gateHost(hostname)})
    },
  }
  const syncStore=syncDir?new SyncStore(syncDir):null
  let syncNotifications=[]
  const sync=syncStore?new WorkspaceSync({
    store:syncStore,
    getScope:()=>{
      if(!syncRuntime||!syncRuntime.enabled||!syncRuntime.token)return null
      const cfg=syncConfig.profiles[syncRuntime.scopeKey]
      if(!cfg||cfg.enabled!==true)return null
      return {scopeKey:syncRuntime.scopeKey,profileId:cfg.profileId,workspaceId:cfg.workspaceId,root:cfg.root,
        origin:cfg.endpoint,token:syncRuntime.token,enabled:true,watch:cfg.watch===true,
        headers:{token:syncRuntime.token,Domain:cfg.domain||new URL(cfg.endpoint).hostname,'X-workspace-sync-Version':'juscite-workspace/0.1'}}
    },
    transport:syncTransport,
    onNotify:(payload)=>{syncNotifications.push({...payload,at:new Date().toISOString()});if(syncNotifications.length>50)syncNotifications.shift()},
  }):null

  async function activateSyncProfile(){
    const key=syncConfig.active
    const cfg=key?syncConfig.profiles[key]:null
    if(!cfg){syncRuntime=null;return null}
    let token=''
    try{token=keychain?.get?String((await keychain.get(cfg.credentialRef))||''):''}catch{token=''}
    syncRuntime={scopeKey:key,enabled:cfg.enabled===true&&token!=='',token}
    if(!sync||!cfg.enabled){sync?.stop?.();return cfg}
    if(existsSync(cfg.root))sync.refresh();else sync.stop()
    return cfg
  }
  async function configureSync(bound,key,q){
    if(!sync)throw fileError('sync_unavailable','同步存储未配置（dataDir 缺失）',503)
    let endpoint
    try{endpoint=new URL(String(q?.endpoint??''))}catch{throw fileError('sync_endpoint_invalid','请提供合法的同步端点（http/https）',400)}
    if(!['http:','https:'].includes(endpoint.protocol)||endpoint.username||endpoint.password)throw fileError('sync_endpoint_invalid','同步端点须为 http/https 且不得内嵌凭据',400)
    if(endpoint.pathname&&endpoint.pathname!=='/'||endpoint.search||endpoint.hash)throw fileError('sync_endpoint_invalid','同步端点只能是协议+主机(+/端口)的根地址',400)
    const profileId=String(q?.profile_id??q?.profileId??'default').trim()
    const workspaceId=String(q?.workspace_id??q?.workspaceId??bound.caseId).trim()
    if(!/^[A-Za-z0-9._-]{1,64}$/.test(profileId)||!/^[A-Za-z0-9._-]{1,64}$/.test(workspaceId))throw fileError('sync_scope_invalid','profileId/workspaceId 只允许字母数字与 . _ -（≤64）',400)
    const scopeKey=`${profileId}/${workspaceId}`
    const credentialRef=`workspace.sync.credential.${profileId}.${workspaceId}`
    const prev=syncConfig.profiles[scopeKey]
    if(q?.credential!==undefined&&q.credential!==null){
      if(typeof q.credential!=='string'||!q.credential)throw fileError('sync_credential_invalid','凭据须为非空字符串',400)
      if(typeof keychain?.set!=='function')throw fileError('sync_keychain_unavailable','系统密钥桥不可用，凭据不落明文配置',503)
      await keychain.set(credentialRef,q.credential)
    }
    const enabled=q?.enabled===true
    const profile={profileId,workspaceId,caseId:bound.caseId,root:bound.root,rootName:bound.rootName||basename(bound.root),
      endpoint:endpoint.origin,domain:endpoint.hostname,credentialRef,enabled,watch:q?.watch===true,updatedAt:new Date().toISOString()}
    const rootChanged=!!prev&&(resolve(prev.root)!==resolve(profile.root)||prev.endpoint!==profile.endpoint)
    syncConfig.profiles[scopeKey]=profile
    syncConfig.active=enabled?scopeKey:syncConfig.active
    saveSyncConfig()
    syncNotifications=[]
    // 同 scopeKey 换根/换端点：先清旧 held tmp/队列/旧回执，再按新配置刷新（旧回执不写新 scope）
    if(rootChanged&&typeof sync.resetForRootChange==='function')sync.resetForRootChange(scopeKey)
    await activateSyncProfile()
    return {configured:true,profileId,workspaceId,scopeKey,enabled,watch:profile.watch,
      credentialStored:!!(await keychain?.get?.(credentialRef).catch(()=>''))||q?.credential!==undefined,
      sync:syncStatusView()}
  }
  function syncStatusView(){
    if(!sync)return {state:'unavailable',error:'sync_unavailable',held:[],waiting:[],pending:[],enabled:false}
    const key=syncConfig.active
    const cfg=key?syncConfig.profiles[key]:null
    const base=sync.status()
    const enabled=!!cfg?.enabled
    if(!cfg)return {...base,state:base.state==='error'?base.state:'disabled',enabled:false,notifications:syncNotifications.length}
    if(!enabled)return {...base,state:base.state==='error'?base.state:'disabled',enabled:false,profileId:cfg.profileId,workspaceId:cfg.workspaceId,notifications:syncNotifications.length}
    const state=base.state==='disabled'||base.state==='unavailable'?'unavailable':base.state
    return {...base,state,enabled:true,profileId:cfg.profileId,workspaceId:cfg.workspaceId,notifications:syncNotifications.length,
      ...(state==='unavailable'&&!syncRuntime?.token?{error:'sync_credential_missing'}:{})}
  }
  async function syncRun(bound,q){
    if(!sync)throw fileError('sync_unavailable','同步存储未配置',503)
    const cfg=syncConfig.active?syncConfig.profiles[syncConfig.active]:null
    if(!cfg||cfg.caseId!==bound.caseId||resolve(cfg.root)!==resolve(bound.root))throw fileError('sync_not_configured','本案件尚未配置同步 profile（须先显式 configure/enable）',409)
    if(cfg.enabled!==true)throw fileError('sync_disabled','同步未启用；默认本地不外发',409)
    if(!syncRuntime||!syncRuntime.token){await activateSyncProfile()}
    const mode=['full','down','lock'].includes(q?.mode)?q.mode:'down'
    const status=await sync.trigger(mode)
    return {sync:syncStatusView(),status}
  }
  function syncCancel(){if(sync)sync.cancel();return {sync:syncStatusView(),cancelled:true}}

  async function syncInit(){
    if(!sync)return
    const cfg=syncConfig.active?syncConfig.profiles[syncConfig.active]:null
    if(cfg&&cfg.enabled===true){await activateSyncProfile()}
  }
  void syncInit()

  function close(){
    for(const run of runs.values()){if(run.active)run.controller.abort(Object.assign(new Error('插件已卸载'),{code:'cancelled'}))}
    try{sync?.stop?.()}catch{}
    try{libraryDb?.close?.()}catch{/* 可重复释放 */}
    libraryDb=null
    cleanup()
  }

  return {bindRoot,requireRoot,bindingForCase,planWith,confirmPlan,executePlan,executeAsTool,startRun,statusRun,cancelRun,
    writeText,editText,originalSet,isOriginal,
    registerFileLink,listFileLinks,resolveFileLink,recordCloudReceipt,recordUpdateDiagnostic,listUpdateDiagnostics,
    configureSync,syncStatusView,syncRun,syncCancel,sync,close,
    _sync:{getConfig:()=>syncConfig,activateSyncProfile,syncDir}}
}

/* ── 模型工具与 HTTP 路线注册 ─────────────────────────────────────── */
export function registerFiles(ctx,deps){
  const {defineTool:tool=defineTool,dataDir,readWorkspacePath,materialJobs,batch,team,access,keychain,apiRoute,assertOutbound}=deps
  const service=createFilesService({dataDir,readWorkspacePath,materialJobs,batch,keychain,assertOutbound:assertOutbound||ctx.connection?.assertOutbound})
  const toolCase=(args)=>args?.case_id??args?.caseId
  ctx.tools.register(tool({
    name:'files_plan',
    description:'只读预演案卷目录整理（move/copy/mkdir/trash）：返回归一 entries、state_digest 指纹与跳过项，不写盘。路径都在案卷根内（相对路径），原件只读。',
    policy:'auto',
    parameters:{
      case_id:{type:'string',required:true,description:'案件 id'},
      action:{type:'string',required:true,description:'move|copy|mkdir|trash'},
      entries:{type:'array',required:true,items:{type:'object',additionalProperties:true},description:'条目 [{path, to?}]（move/copy 带 to）'},
    },
    output:{schema:{type:'object',additionalProperties:true}},
    async execute(args){
      const bound=service.bindingForCase(toolCase(args))
      return service.planWith(bound,`tool:${bound.caseId}`,{action:args?.action,entries:args?.entries})
    },
    presentCall:()=>({card:'generic',title:'文件整理预演',kind:'read'}),
  }))
  ctx.tools.register(tool({
    name:'files_execute',
    description:'执行已由 GUI 批准卡确认的案卷整理清单（须带批准卡发放的一次性 confirm_token；模型传 skip/entries/state_digest 无效）。',
    policy:'on-request',
    parameters:{
      case_id:{type:'string',required:true,description:'案件 id'},
      plan_token:{type:'string',required:true,description:'files_plan/HTTP plan 返回的 planToken'},
      confirm_token:{type:'string',required:true,description:'批准卡确认后发放的一次性 confirmToken'},
      skip:{type:'boolean',description:'仅当批准卡明确 unchecked 时生效；否则拒绝'},
    },
    output:{schema:{type:'object',additionalProperties:true}},
    async execute(args){return service.executeAsTool(toolCase(args),args)},
    presentCall:()=>({card:'generic',title:'执行文件整理',kind:'write'}),
  }))
  ctx.tools.register(tool({
    name:'files_write_text',
    description:'在案卷根内写出一份文本底稿/派生文本（MODE_NEW 严格命名）；登记在册的原件只读，覆盖原件返回 original_readonly 并提示另存副本。',
    policy:'on-request',
    parameters:{
      case_id:{type:'string',required:true,description:'案件 id'},
      path:{type:'string',required:true,description:'案卷根内相对路径（新造名）'},
      text:{type:'string',required:true,description:'UTF-8 文本'},
    },
    output:{schema:{type:'object',additionalProperties:true}},
    async execute(args){const bound=service.bindingForCase(toolCase(args));return service.writeText(bound,null,{path:args?.path,text:args?.text})},
    presentCall:()=>({card:'generic',title:'写出文本底稿',kind:'write'}),
  }))
  ctx.tools.register(tool({
    name:'files_edit_text',
    description:'按唯一原文替换文本底稿：缺省只出 diff 不写盘（dry_run）；apply:true 时带上 previewToken 做版本比较后原子替换，冲突 409；原件只读；重复/重叠 oldText 拒绝。',
    policy:'on-request',
    parameters:{
      case_id:{type:'string',required:true,description:'案件 id'},
      path:{type:'string',required:true,description:'案卷根内相对路径（读已有名走 MODE_EXISTING）'},
      old_text:{type:'string',required:true,description:'要替换的唯一原文'},
      new_text:{type:'string',required:true,description:'替换后的文本'},
      apply:{type:'boolean',description:'true 才落盘；缺省只预览 diff'},
      preview_token:{type:'string',description:'预览返回的 previewToken'},
    },
    output:{schema:{type:'object',additionalProperties:true}},
    async execute(args){const bound=service.bindingForCase(toolCase(args));return service.editText(bound,null,args)},
    presentCall:()=>({card:'generic',title:'编辑文本底稿',kind:'write'}),
  }))

  const checked=async(a,caseId,action)=>{await a.check(caseId,action)}
  mountCaseActions(ctx,{team,access},'file-actions',{
    '':async(_q,a)=>({cases:(await a.cases()).map(({id,title})=>({id,title}))}),
    '/bind-root':async(q,a)=>{
      const caseId=String(q?.caseId??q?.case_id??'')
      if(!caseId)throw fileError('case_required','缺少案件 id',400)
      await checked(a,caseId,'view')
      return service.bindRoot(caseId,a)
    },
    '/plan':async(q,a)=>{
      const bound=service.requireRoot(q?.root_token??q?.rootToken,a)
      await checked(a,bound.caseId,'view')
      return service.planWith(bound,a.key,q)
    },
    '/confirm':async(q,a)=>{
      const bound=service.requireRoot(q?.root_token??q?.rootToken,a)
      await checked(a,bound.caseId,'edit')
      return service.confirmPlan(bound,a.key,q)
    },
    '/execute':async(q,a)=>{
      const bound=service.requireRoot(q?.root_token??q?.rootToken,a)
      await checked(a,bound.caseId,'edit')
      return service.executePlan(bound,a.key,q)
    },
    '/status':async(q,a)=>{
      const bound=service.requireRoot(q?.root_token??q?.rootToken,a)
      await checked(a,bound.caseId,'view')
      return service.statusRun(bound,q)
    },
    '/cancel':async(q,a)=>{
      const bound=service.requireRoot(q?.root_token??q?.rootToken,a)
      await checked(a,bound.caseId,'edit')
      return service.cancelRun(bound,q)
    },
    '/write-text':async(q,a)=>{
      const bound=service.requireRoot(q?.root_token??q?.rootToken,a)
      await checked(a,bound.caseId,'edit')
      return service.writeText(bound,a.key,q)
    },
    '/edit-text':async(q,a)=>{
      const bound=service.requireRoot(q?.root_token??q?.rootToken,a)
      await checked(a,bound.caseId,'edit')
      return service.editText(bound,a.key,q)
    },
    '/batch':async(q,a)=>{
      const bound=service.requireRoot(q?.root_token??q?.rootToken,a)
      await checked(a,bound.caseId,'edit')
      if(!batch?.run)throw fileError('batch_unavailable','批量搬删服务未接线',503)
      const result=await batch.run({caseId:bound.caseId,root:bound.root,op:q?.op,items:q?.items,batchId:q?.batch_id??q?.batchId})
      return {result}
    },
    '/sync/configure':async(q,a)=>{
      const bound=service.requireRoot(q?.root_token??q?.rootToken,a)
      await checked(a,bound.caseId,'edit')
      return service.configureSync(bound,a.key,q)
    },
    '/sync/status':async(q,a)=>{
      const bound=service.requireRoot(q?.root_token??q?.rootToken,a)
      await checked(a,bound.caseId,'view')
      return service.syncStatusView()
    },
    '/sync/run':async(q,a)=>{
      const bound=service.requireRoot(q?.root_token??q?.rootToken,a)
      await checked(a,bound.caseId,'edit')
      return service.syncRun(bound,q)
    },
    '/sync/cancel':async(_q,_a)=>service.syncCancel(),
    '/file-library/register':async(q,a)=>{
      const caseId=String(q?.caseId??q?.case_id??'')
      if(!caseId)throw fileError('case_required','缺少案件 id',400)
      await checked(a,caseId,'edit')
      return service.registerFileLink(caseId,q)
    },
    '/file-library/list':async(q,a)=>{
      const caseId=String(q?.caseId??q?.case_id??'')
      await checked(a,caseId,'view')
      return service.listFileLinks(caseId,{includeDeleted:q?.includeDeleted===true||q?.include_deleted===true})
    },
    '/file-library/resolve':async(q,a)=>{
      const caseId=String(q?.caseId??q?.case_id??'')
      await checked(a,caseId,'view')
      return service.resolveFileLink(caseId,q)
    },
    '/file-library/cloud':async(q,a)=>{
      const caseId=String(q?.caseId??q?.case_id??'')
      await checked(a,caseId,'edit')
      const fileId=String(q?.fileId??q?.file_id??'')
      return service.recordCloudReceipt(caseId,fileId,q?.receipt??q?.result??q)
    },
  })
  if(typeof apiRoute==='function'){
    apiRoute('/update-diagnostics',['GET','HEAD','POST'],async request=>{
      const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}})
      if(request.method==='GET'||request.method==='HEAD'){
        const limit=Number(new URL(request.url).searchParams.get('limit'))||50
        return json({ok:true,events:service.listUpdateDiagnostics(limit)})
      }
      let body
      try{body=await request.json()}catch{throw fileError('invalid_json','请求体不是 JSON',400)}
      if(body?.ok===true)return json({ok:true,recorded:false,events:service.listUpdateDiagnostics(10)})
      const event=service.recordUpdateDiagnostic(body??{})
      return json({ok:true,recorded:true,event,events:service.listUpdateDiagnostics(10)})
    })
    apiRoute('/file-digest',['POST'],async request=>{
      const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}})
      let body
      try{body=await request.json()}catch{throw fileError('invalid_json','请求体不是 JSON',400)}
      const caseId=String(body?.caseId??body?.case_id??'')
      if(!caseId)throw fileError('case_required','缺少案件 id',400)
      const found=readWorkspacePath(caseId)
      const regs=new Map()
      const findReg=(rel)=>{
        if(regs.has(rel))return regs.get(rel)
        let hit=null
        try{
          const {jobs=[]}=materialJobs?.list?.(caseId)??{}
          for(const job of jobs)for(const item of job.items??[]){
            if(typeof item.path==='string'&&normKey(item.path)===normKey(rel)){hit=item;break}
          }
        }catch{/* 登记表不可读按未登记 */}
        regs.set(rel,hit)
        return hit
      }
      const hashOne=async(rawPath)=>{
        let rel
        try{rel=pathnorm.normRelpath(rawPath,MODE_EXISTING)}catch(e){throw fileError('path_rejected',e.reason||e.message,422)}
        if(!rel)throw fileError('path_required','缺少文件路径',400)
        const located=localfs.locate(rel,[{path:found.root}],{},MODE_EXISTING)
        if(!located.ok)throw fileError('path_rejected',located.error,422)
        if(!located.rest)throw fileError('not_a_file','目标不是普通文件',422)
        const st=await stat(located.abs).catch(()=>null)
        if(!st)throw fileError('file_not_found','文件不存在',404)
        if(st.isDirectory())throw fileError('not_a_file','目标是目录，拒绝计算摘要',422)
        if(!st.isFile())throw fileError('not_a_file','目标不是普通文件',422)
        const reg=findReg(rel)
        const regDigest=reg&&(typeof reg.digest==='string'?reg.digest:(reg.digest?.sha256||reg.sha256))
        if(regDigest)return {ok:true,path:rel,name:basename(located.abs),size:reg.size??st.size,sha256:regDigest,sourceId:reg.materialId??null,revision:reg.revision??null,cached:true}
        let hashed
        try{hashed=await streamSha256(located.abs,{signal:request.signal})}catch(e){
          if(e?.code==='changed_during_read')return {ok:false,error:'changed_during_read',path:rel}
          if(['EACCES','EPERM'].includes(e?.code))throw fileError('unreadable','文件不可读，拒绝计算摘要',403)
          if(e?.code==='ENOENT')throw fileError('file_not_found','文件不存在',404)
          throw e
        }
        return {ok:true,path:rel,name:basename(located.abs),size:hashed.size,mtimeMs:hashed.mtimeMs,sha256:hashed.sha256,sourceId:reg?.materialId??null,revision:reg?.revision??null,cached:false}
      }
      const paths=Array.isArray(body?.paths)?body.paths:(body?.comparePath?[body.path,body.comparePath]:null)
      if(paths){
        if(paths.length!==2||paths.some(p=>typeof p!=='string'))throw fileError('compare_invalid','对比须给两条案卷相对路径',400)
        const a=await hashOne(paths[0]),b=await hashOne(paths[1])
        if(a.ok===false||b.ok===false)return json({ok:false,error:a.error||b.error,items:[a,b]},409)
        return json({ok:true,items:[a,b],match:a.sha256===b.sha256,compared:[paths[0],paths[1]]})
      }
      if(typeof body?.path!=='string')throw fileError('path_required','缺少文件路径',400)
      const one=await hashOne(body.path)
      if(one.ok===false)return json(one,409)
      return json(one)
    })
  }
  ctx.effect(()=>()=>service.close())
  return service
}
