/**
 * P11-W05 批量搬删薄桥（workspace）：把 DocClauseOS 的 DriveFilesService.copy 与
 * DriveFoldersService.moveItems/deleteItems（vendor/access-deps/*.mjs）接到本机案卷根与现
 * 材料登记（repo=现案卷文件登记、storage=本机 fs、actor=当前用户）。
 *
 * 语义：
 *  - 逐件返回 {from,to,status,error?}；越权/非法路径整批预检拒绝、不部分执行；
 *  - copy 去重名（AclRef copyName 序号，不覆盖）；move 拒子目录环与目标同名覆盖；
 *  - delete 走存储补偿：任一失败时已移入回收副本的逐件复原并把补偿结果返回；
 *  - 有文档/证据引用（材料登记表路径，含目录子树）的 move/delete 先返回
 *    needs_owner_update:true 拒绝直接破坏原件路径；
 *  - 已成功项按 batch_id 记在 dataDir/workspace-data/file-batches/<id>.json，重跑不重做。
 */
import {createRequire} from 'node:module'
import {dirname,basename,join,resolve,relative} from 'node:path'
import {existsSync,mkdirSync,readFileSync,readdirSync,renameSync,statSync as fsStatSync,writeFileSync} from 'node:fs'
import {copyFile,mkdir,readdir,rename,rm,stat,unlink} from 'node:fs/promises'
import {randomBytes} from 'node:crypto'
import {defineTool} from '@deepseek-ai/dsh-tools'
import {DriveError,DriveFilesService,copyName} from './vendor/access-deps/drive.files.service.mjs'
import {DriveFoldersService} from './vendor/access-deps/drive.folders.service.mjs'

const require=createRequire(import.meta.url)
const pathnorm=require('./upstream/workspace-sync/pathnorm.js')
const localfs=require('./upstream/workspace-sync/localfs.js')

const BACKUP_DIR=localfs.BACKUP_DIR
const TRASH_DIR=localfs.TRASH_DIR
const LOCKED_CODES=new Set(['EBUSY','EPERM','EACCES'])

function batchError(code,message,status=422,extra={}){return Object.assign(new Error(message),{code,workspaceStatus:status,...extra})}
function normKey(rel){return pathnorm.nfc(String(rel).replace(/\\/g,'/').replace(/^\.\//,'')).toLowerCase()}

export function createFilesBatchService({dataDir,materialJobs,readWorkspacePath}={}){
  const batchesDir=dataDir?join(dataDir,'workspace-data','file-batches'):null
  const activity=[]
  let closed=false
  function originalSet(caseId){
    const set=new Set()
    try{
      const {jobs=[]}=materialJobs?.list?.(caseId)??{}
      for(const job of jobs)for(const item of job.items??[])if(typeof item.path==='string'&&item.path.trim())set.add(normKey(item.path))
    }catch{/* 登记表不可读按空表 */}
    try{
      const path=join(dataDir,'workspace-data','material-jobs','cases',Buffer.from(String(caseId),'utf8').toString('hex')+'.json')
      const manifest=JSON.parse(readFileSync(path,'utf8'))
      for(const row of Object.values(manifest.materials??{}))if(typeof row?.path==='string'&&row.path.trim())set.add(normKey(row.path))
    }catch{/* 无 manifest */}
    return set
  }
  const touchedByOriginal=(set,rel)=>{
    const k=normKey(rel)
    for(const o of set)if(o===k||o.startsWith(k+'/'))return true
    return false
  }

  async function run({caseId,root,op,items,batchId}={}){
    if(closed)throw batchError('files_batch_closed','批量服务已关闭',503)
    if(!['copy','move','delete'].includes(op))throw batchError('batch_op_invalid','op 只支持 copy/move/delete',400)
    if(!Array.isArray(items)||items.length===0||items.length>200)throw batchError('batch_items_invalid','请选择 1 至 200 项',400)
    if(typeof root!=='string'||!root)throw batchError('root_required','缺少案卷根',400)
    const rootAbs=resolve(root)
    let safeBatchId=null
    if(batchId!==undefined&&batchId!==null&&batchId!==''){
      if(!/^[A-Za-z0-9._-]{1,64}$/.test(String(batchId)))throw batchError('batch_id_invalid','batch_id 只允许字母数字与 . _ -',400)
      safeBatchId=`${String(batchId)}`
    }
    const priorStore=(()=>{
      if(!safeBatchId||!batchesDir)return null
      try{return JSON.parse(readFileSync(join(batchesDir,safeBatchId+'.json'),'utf8'))}catch{return null}
    })()
    const orig=op==='copy'?new Set():originalSet(caseId)

    // ── 全批预检：任何越权/非法项整批拒绝，不部分执行 ──
    const checked=[]
    const invalid=[]
    for(const [index,item] of items.entries()){
      const fromRaw=item?.from,toRaw=item?.to
      const prior=priorStore?.items?.[index]
      if(prior&&prior.status==='ok'&&prior.from===fromRaw){checked.push({index,from:prior.from,to:prior.to,prior});continue}
      let fromRel,toRel=null,fromLoc,toLoc=null
      try{
        fromRel=pathnorm.normRelpath(fromRaw,pathnorm.MODE_EXISTING)
        if(!fromRel)throw Object.assign(new Error('源路径不能为空'),{reason:'源路径不能为空'})
        fromLoc=localfs.locate(fromRel,[{path:rootAbs}],{},pathnorm.MODE_EXISTING)
        if(!fromLoc.ok)throw Object.assign(new Error(fromLoc.error),{reason:fromLoc.error})
        if(op!=='delete'){
          const rawTo=toRaw!==undefined&&toRaw!==null&&toRaw!==''?toRaw:fromRel
          toRel=pathnorm.normRelpath(rawTo,pathnorm.MODE_NEW)
          if(!toRel)throw Object.assign(new Error('目标路径不能为空'),{reason:'目标路径不能为空'})
          toLoc=localfs.locate(toRel,[{path:rootAbs}],{},pathnorm.MODE_NEW)
          if(!toLoc.ok)throw Object.assign(new Error(toLoc.error),{reason:toLoc.error})
        }
      }catch(e){
        const rec={index,from:item?.from??'',to:item?.to??null,status:'rejected',error:'path_escape',why:e.reason||e.message}
        invalid.push(rec);checked.push(rec);continue
      }
      checked.push({index,from:fromRel,to:toRel,fromAbs:fromLoc.abs,toAbs:toLoc?.abs??null})
    }
    if(invalid.length){
      return {ok:false,status:'rejected',error:'path_escape',message:'存在越权或非法路径，整批未执行',items:checked.map(row=>({from:row.from,to:row.to??null,status:row.status||'skipped',...(row.error?{error:row.error}:{}),...(row.prior?{reused:true}:{})})),executed:0}
    }
    // ── 文档/证据引用预检：move/delete 直接破坏原件路径前要求 owner 更新 ──
    if(op!=='copy'){
      for(const row of checked){
        if(row.prior)continue
        if(touchedByOriginal(orig,row.from)){
          return {ok:false,status:'needs_owner_update',needs_owner_update:true,error:'needs_owner_update',
            message:'目标路径有材料/证据引用，须先由 owner 更新引用后再改名或删除',
            items:checked.map(r=>({from:r.from,to:r.to??null,status:'rejected',error:r.index===row.index?'needs_owner_update':(r.prior?'ok':'skipped'),needs_owner_update:r.index===row.index}))}
        }
      }
    }

    // ── 本机 adapter（repo/policy/storage/activity 注入 AclRef 服务） ──
    const caseRoot=rootAbs
    const activityRepo={
      async recordFile(fileId,userId,kind,detail){activity.push({kind,fileId,userId,...(detail?{detail}:{})})},
      async recordWorkspace(workspaceId,userId,kind,detail,extra){activity.push({kind,workspaceId,userId,...(extra?extra:{})})},
    }
    const nameOverrides=new Map()
    const basePolicy={
      async scope(actor,workspaceId,need){if(workspaceId!==caseId)throw new DriveError(403,'目标工作区不属于当前案件','workspace_forbidden')},
      async folderInScope(actor,folderId,workspaceId){
        if(!folderId)return
        const norm=pathnorm.normRelpath(folderId,pathnorm.MODE_NEW)
        const loc=localfs.locate(norm,[{path:caseRoot}],{},pathnorm.MODE_NEW)
        if(!loc.ok)throw new DriveError(400,loc.error,'folder_outside_root')
      },
      async file(actor,fileId,need){
        const rel=pathnorm.normRelpath(fileId,pathnorm.MODE_EXISTING)
        const loc=localfs.locate(rel,[{path:caseRoot}],{},pathnorm.MODE_EXISTING)
        if(!loc.ok)throw new DriveError(400,loc.error,'path_escape')
        if(!existsSync(loc.abs))throw new DriveError(404,'源文件不存在：'+rel,'file_not_found')
        const st=fsStatSync(loc.abs)
        const name=nameOverrides.get(rel)||basename(rel)
        return {id:rel,name,userId:actor.userId,workspaceId:caseId,folderId:dirname(rel)==='.'?'':dirname(rel),
          storagePath:rel,sizeBytes:st.size,extension:basename(rel).includes('.')?('.'+basename(rel).split('.').pop().toLowerCase()):'',
          checksum:'',description:'',isDirectory:st.isDirectory()}
      },
      async folder(actor,folderId,need){
        const rel=pathnorm.normRelpath(folderId,pathnorm.MODE_EXISTING)
        const loc=localfs.locate(rel,[{path:caseRoot}],{},pathnorm.MODE_EXISTING)
        if(!loc.ok)throw new DriveError(400,loc.error,'path_escape')
        if(!existsSync(loc.abs)||!fsStatSync(loc.abs).isDirectory())throw new DriveError(404,'源目录不存在：'+rel,'folder_not_found')
        if(need==='write'&&touchedByOriginal(originalSet(caseId),rel))throw new DriveError(409,'目标目录含需 owner 更新的原件引用','needs_owner_update')
        return {id:rel,name:basename(rel),userId:actor.userId,workspaceId:caseId}
      },
    }
    const workspaceIdOf=()=>caseId
    const absOf=(rel)=>join(caseRoot,rel)
    const repository={
      async fileNameExists({folderId,name}){
        const rel=[folderId||'',name].filter(Boolean).join('/')
        if(!rel||rel==='.')return false
        const target=absOf(rel)
        if(!target.startsWith(rootAbs))return true
        if(existsSync(target))return true
        // 平台不区分大小写时的等价名也算已存在（不覆盖）
        try{
          const dir=dirname(target),base=name
          if(existsSync(dir))return readdirSync(dir).some(n=>n.toLowerCase()===base.toLowerCase())
        }catch{/* ignore */}
        return false
      },
      async createCopies({userId,workspaceId,files}){
        const created=[]
        for(const file of files){
          const destRel=[file.folderId||'',file.name].filter(Boolean).join('/')
          created.push({file:{id:file.id,name:file.name,storagePath:destRel,folderId:file.folderId,workspaceId,userId},version:{id:file.id+'-v1'}})
        }
        return created
      },
    }
    const storageOps=new Map()
    const storage={
      async copyThenCommit(key,copies,commit){
        const done=[]
        try{
          for(const c of copies){
            const src=absOf(c.sourceRef),dst=absOf(c.destinationRef)
            if(!src.startsWith(rootAbs)||!dst.startsWith(rootAbs))throw new DriveError(400,'路径越权','path_escape')
            if(existsSync(dst))throw new DriveError(409,'目标已存在：'+c.destinationRef,'target_exists')
            await mkdir(dirname(dst),{recursive:true})
            await copyFile(src,dst,1) // COPYFILE_EXCL
            done.push(dst)
          }
          return await commit({id:key})
        }catch(e){
          for(const dst of done.reverse())await unlink(dst).catch(()=>{})
          throw e
        }
      },
      async reconcileDelete(opId){
        const op=storageOps.get(opId)
        if(!op)return null
        if(!op.failed||!op.failed.length){return {status:'trash_copy',kept:op.moved.length,note:'已移入 .workspace_sync-backup/.trash 回收副本（未进系统回收站）'}}
        const restored=[],failedRestore=[]
        for(const entry of [...op.moved].reverse()){
          try{
            if(existsSync(entry.orig))throw Object.assign(new Error('原位置已出现同名文件'),{code:'EEXIST'})
            await mkdir(dirname(entry.orig),{recursive:true})
            await rename(entry.trash,entry.orig)
            restored.push(entry.rel)
          }catch(e){failedRestore.push({rel:entry.rel,error:e.code||e.message})}
        }
        return {status:failedRestore.length?'partial':'compensated',failed:op.failed,restored,failedRestore,
          note:'删除失败已按存储补偿回滚已移走的条目'}
      },
    }
    const repo={...repository,
      async moveItems({userId,files:moves,folders}){
        const moved=[]
        for(const mv of moves){
          const srcAbs=absOf(mv.fileId),base=basename(mv.fileId)
          const targetDir=mv.targetFolderId||''
          if(mv.targetWorkspaceId!==caseId)throw new DriveError(403,'跨工作区移动不允许','workspace_forbidden')
          const destRel=[targetDir,nameOverrides.get(mv.fileId)||base].filter(Boolean).join('/')
          const dstAbs=absOf(destRel)
          if(!dstAbs.startsWith(rootAbs))throw new DriveError(400,'目标越权','path_escape')
          if(existsSync(dstAbs))throw new DriveError(409,'目标已存在：'+destRel,'target_exists')
          await mkdir(dirname(dstAbs),{recursive:true})
          await rename(srcAbs,dstAbs)
          moved.push({id:mv.fileId,name:basename(destRel),folderId:targetDir,storagePath:destRel,userId,workspaceId:caseId,from:mv.fileId,to:destRel})
        }
        for(const mv of folders){
          if(mv.targetWorkspaceId!==caseId)throw new DriveError(403,'跨工作区移动不允许','workspace_forbidden')
          const srcAbs=absOf(mv.folderId)
          const destRel=[mv.targetFolderId||'',basename(mv.folderId)].filter(Boolean).join('/')
          const dstAbs=absOf(destRel)
          if(!dstAbs.startsWith(rootAbs))throw new DriveError(400,'目标越权','path_escape')
          if(existsSync(dstAbs))throw new DriveError(409,'目标已存在：'+destRel,'folder_name_exists')
          await mkdir(dirname(dstAbs),{recursive:true})
          await rename(srcAbs,dstAbs)
          moved.push({id:mv.folderId,name:basename(destRel),folderId:mv.targetFolderId||'',storagePath:destRel,userId,workspaceId:caseId,from:mv.folderId,to:destRel,isFolder:true})
        }
        return {files:moved.filter(x=>!x.isFolder),folders:moved.filter(x=>x.isFolder)}
      },
      async deleteItemsWithStorageOperation({fileIds,folderIds}){
        const opId='del-'+randomBytes(8).toString('hex')
        const moved=[],failed=[]
        const stamp=String(Date.now())
        const trashOf=(rel)=>join(rootAbs,BACKUP_DIR,TRASH_DIR,`${rel}.${stamp}`)
        for(const [kind,ids] of [['file',fileIds||[]],['folder',folderIds||[]]]){
          for(const rel of ids){
            const srcAbs=absOf(rel)
            const trash=trashOf(rel)
            try{
              if(!existsSync(srcAbs))throw Object.assign(new Error('不存在'),{code:'ENOENT'})
              await mkdir(dirname(trash),{recursive:true})
              await rename(srcAbs,trash)
              moved.push({rel,kind,orig:srcAbs,trash})
            }catch(e){
              failed.push({rel,kind,code:e.code||e.message})
              if(LOCKED_CODES.has(e.code)){
                // 继续尝试其余项？原 AclRef 逐项删除，失败后 reconcileDelete 补偿
              }
            }
          }
        }
        storageOps.set(opId,{moved,failed})
        if(activity.length>5000)activity.splice(0,1000)
        return {storageOperationId:opId,filesDeleted:failed.length?0:moved.filter(x=>x.kind==='file').length,
          foldersDeleted:failed.length?0:moved.filter(x=>x.kind==='folder').length,
          ...(failed.length?{failed}:{})}
      },
    }
    const foldersRepo={
      async collectFolderTree(id){
        if(!existsSync(absOf(id))||!fsStatSync(absOf(id)).isDirectory())return [id]
        const out=[id]
        const walk=async(absDir,relDir)=>{
          let ents=[]
          try{ents=await readdir(absDir,{withFileTypes:true})}catch{return}
          for(const ent of ents){
            if(ent.isDirectory()&&!ent.isSymbolicLink()){
              const rel=relDir+'/'+ent.name
              out.push(rel)
              await walk(join(absDir,ent.name),rel)
            }
          }
        }
        await walk(absOf(id),id)
        return out
      },
      async listFilesInFolders(ids){
        const out=[]
        for(const id of ids){
          const abs=absOf(id)
          let ents=[]
          try{ents=await readdir(abs,{withFileTypes:true})}catch{continue}
          for(const ent of ents)if(ent.isFile()&&!ent.isSymbolicLink())out.push({id:[id,ent.name].join('/')})
        }
        return out
      },
      async folderNameExists({folderId,name}){
        const rel=[folderId||'',name].filter(Boolean).join('/')
        return existsSync(absOf(rel))
      },
      async folderMoveIsAcyclic(folderId,targetFolderId){
        const src=normKey(folderId),tgt=normKey(targetFolderId||'')
        if(!tgt)return true
        return !(tgt===src||tgt.startsWith(src+'/'))
      },
    }
    const actor={userId:'local_single_user'}
    const policy={
      ...basePolicy,
      async file(a,id,need){
        const rec=await basePolicy.file(a,id,need)
        if(need==='write'&&touchedByOriginal(originalSet(caseId),rec.id))throw new DriveError(409,'需先由 owner 更新引用','needs_owner_update')
        return rec
      },
      async folder(a,id,need){return basePolicy.folder(a,id,need)},
    }
    const filesSvc=new DriveFilesService({repository:repo,policy,activity:activityRepo,storage,effects:{async indexVersion(){}}})
    const dirsSvc=new DriveFoldersService({folders:foldersRepo,files:repo,policy,activity:activityRepo,storage})

    const out=[]
    let executed=0
    if(op==='delete'){
      const pendingRows=checked.filter(row=>!row.prior)
      try{
        const fileIds=[],folderIds=[]
        for(const row of pendingRows){
          const st=fsStatSync(row.fromAbs)
          if(st.isDirectory())folderIds.push(row.from);else fileIds.push(row.from)
        }
        const r=await dirsSvc.deleteItems(actor,{fileIds,folderIds})
        executed=pendingRows.length
        const failedList=r.compensation?.failed||r.failed||[]
        const failMap=new Map(failedList.map(f=>[f.rel,f]))
        const compensated=failedList.length>0
        for(const row of checked){
          if(row.prior){out.push({from:row.from,to:row.to,status:'ok',reused:true});continue}
          const fail=failMap.get(row.from)
          if(fail)out.push({from:row.from,to:null,status:'failed',error:fail.code||'delete_failed',compensation:r.compensation})
          else if(compensated)out.push({from:row.from,to:null,status:'compensated',restored:true,compensation:r.compensation})
          else out.push({from:row.from,to:null,status:'ok',trash:r.compensation?.note})
        }
      }catch(e){
        const code=e?.code||'delete_failed'
        for(const row of checked){if(row.prior)out.push({from:row.from,to:row.to,status:'ok',reused:true});else out.push({from:row.from,to:null,status:'failed',error:code,...(e?.message?{message:e.message}:{})})}
      }
    }else for(const row of checked){
      if(row.prior){out.push({from:row.from,to:row.to,status:'ok',reused:true});continue}
      const base={from:row.from,to:row.to}
      try{
        if(op==='copy'){
          const wanted=row.to||row.from
          nameOverrides.set(row.from,basename(wanted))
          const created=await filesSvc.copy(actor,{fileIds:[row.from],targetWorkspaceId:caseId,targetFolderId:dirname(wanted)==='.'?'':dirname(wanted)})
          nameOverrides.delete(row.from)
          executed++
          out.push({...base,to:created[0]?.storagePath??wanted,status:'ok'})
        }else{
          const st=fsStatSync(row.fromAbs)
          if(st.isDirectory()){
            // 目录移入自身子树 → AclRef folderMoveIsAcyclic 拒绝
            const targetFolder=dirname(row.to)==='.'?'':dirname(row.to)
            const targetRel=row.to
            const isInside=normKey(targetRel)===normKey(row.from)||normKey(targetRel).startsWith(normKey(row.from)+'/')
            if(isInside)throw new DriveError(400,'不能把文件夹移动到自己或子目录里','move_into_descendant')
            const r=await dirsSvc.moveItems(actor,{fileIds:[],folderIds:[row.from],targetWorkspaceId:caseId,targetFolderId:targetFolder})
            executed++
            out.push({...base,to:r.folders?.[0]?.storagePath??row.to,status:'ok'})
          }else{
            nameOverrides.set(row.from,basename(row.to))
            const r=await dirsSvc.moveItems(actor,{fileIds:[row.from],folderIds:[],targetWorkspaceId:caseId,targetFolderId:dirname(row.to)==='.'?'':dirname(row.to)})
            nameOverrides.delete(row.from)
            executed++
            out.push({...base,to:r.files?.[0]?.storagePath??row.to,status:'ok'})
          }
        }
      }catch(e){
        nameOverrides.delete(row.from)
        const code=e?.code||'op_failed'
        const extra=e?.needs_owner_update||code==='needs_owner_update'?{needs_owner_update:true}:{}
        out.push({...base,status:'failed',error:code,...extra,...(e?.message?{message:e.message}:{})})
      }
    }
    const ok=out.every(r=>r.status==='ok')
    const result={ok,status:ok?'completed':'partial',op,caseId,items:out,executed}
    if(safeBatchId&&batchesDir){
      try{
        mkdirSync(batchesDir,{recursive:true})
        const path=join(batchesDir,safeBatchId+'.json')
        writeFileSync(path+'.tmp',JSON.stringify({batchId:safeBatchId,op,caseId,updatedAt:new Date().toISOString(),items:out},null,2),{mode:0o600})
        renameSync(path+'.tmp',path)
      }catch{/* 批次记录落盘失败不影响已执行的逐件结果，如实由调用方看到 */}
    }
    return result
  }

  return {run,close(){closed=true},activity}
}

export function registerFilesBatch(ctx,{dataDir,defineTool:tool=defineTool,materialJobs,readWorkspacePath}={}){
  const service=createFilesBatchService({dataDir,materialJobs,readWorkspacePath})
  ctx.tools.register(tool({
    name:'files_batch',
    description:'批量复制/移动/删除案卷内文件（逐件回执；copy 去重名、move 拒子目录环、越权整批拒、delete 失败补偿可见；有材料/证据引用的路径返回 needs_owner_update 拒绝直接破坏原件）。',
    policy:'on-request',
    parameters:{
      case_id:{type:'string',required:true,description:'案件 id'},
      op:{type:'string',required:true,description:'copy|move|delete'},
      items:{type:'array',required:true,items:{type:'object',additionalProperties:true},description:'[{from,to?}] 相对案卷根的路径'},
      batch_id:{type:'string',description:'可选批次幂等键：已成功项重跑不重做'},
    },
    output:{schema:{type:'object',additionalProperties:true}},
    async execute(args){
      const caseId=args?.case_id??args?.caseId
      if(typeof caseId!=='string'||!caseId)throw batchError('case_required','缺少案件 id',400)
      const found=readWorkspacePath(caseId)
      return service.run({caseId:found.caseId,root:found.root,op:args?.op,items:args?.items,batchId:args?.batch_id??args?.batchId})
    },
    presentCall:()=>({card:'generic',title:'批量搬删文件',kind:'write'}),
  }))
  ctx.effect(()=>()=>service.close())
  return service
}
