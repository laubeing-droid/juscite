import {watch} from 'node:fs'
import {readdir,lstat,realpath,open} from 'node:fs/promises'
import {join,basename} from 'node:path'
import {createHash} from 'node:crypto'
import {extractOriginal} from './ks/source-index.mjs'
import {caseAccess,call,fail} from './qa/groups.js'

const hash=data=>createHash('sha256').update(data).digest('hex')
const excluded=path=>path.split(/[\\/]/).some(name=>/^([.~]|AGENTS\.md$|case\.yaml$|node_modules$|\$RECYCLE.BIN$|System Volume Information$)/i.test(name))
async function rootOf(caseId,hook){
  const row=await call('cases/workbench/workspace-root?id='+encodeURIComponent(caseId),undefined,hook)
  if(row.caseId!==caseId||!row.root||await realpath(row.root)!==row.root)fail('case_root_unavailable',409)
  return row.root
}
async function snapshot(root,path,signal){
  signal.throwIfAborted()
  const file=join(root,path)
  const stat=await lstat(file)
  if(!stat.isFile()||stat.nlink>1||await realpath(file)!==file)fail('unsafe_file',409)
  if(stat.size>20*1024*1024)fail('scan_file_limit',413)
  const handle=await open(file,'r')
  try{
    const now=await handle.stat()
    if(now.ino!==stat.ino||now.dev!==stat.dev||now.nlink>1||now.size!==stat.size)fail('file_changed',409)
    const bytes=await handle.readFile({signal})
    const after=await handle.stat()
    if(now.mtimeMs!==after.mtimeMs||now.size!==bytes.length||await realpath(file)!==file)fail('file_changed',409)
    return {bytes,revision:hash(bytes),stamp:after.mtimeMs}
  }finally{await handle.close()}
}

export function createScanManager(materials,readDirectory=readdir){
  const active=new Map(),db=materials.scanDatabase()
  let closed=false
  db.exec(`CREATE TABLE IF NOT EXISTS source_scan(case_id TEXT PRIMARY KEY,root TEXT,state TEXT,issues TEXT,job TEXT);
    CREATE TABLE IF NOT EXISTS scan_file(id TEXT PRIMARY KEY,case_id TEXT,root TEXT,path TEXT,revision TEXT,stamp INTEGER,state TEXT,reason TEXT);
    UPDATE material_job_steps SET status='interrupted' WHERE job_id IN (SELECT job FROM source_scan WHERE state='running') AND status IN ('pending','running');
    UPDATE material_jobs SET status='interrupted',code='scan_interrupted' WHERE id IN (SELECT job FROM source_scan WHERE state='running') AND kind='source_scan' AND status='running';
    UPDATE source_scan SET state='interrupted' WHERE state='running';`)
  if(!db.prepare('PRAGMA table_info(source_scan)').all().some(col=>col.name==='scanned_at')){
    db.exec('ALTER TABLE source_scan ADD COLUMN scanned_at INTEGER')
  }
  const files=(id,root)=>db.prepare("SELECT * FROM scan_file WHERE case_id=? AND root=? AND state!='deleted' ORDER BY path").all(id,root)
  const state=id=>db.prepare('SELECT * FROM source_scan WHERE case_id=?').get(id)
  const update=db.prepare(`INSERT INTO source_scan(case_id,root,state,issues,job,scanned_at) VALUES(?,?,?,?,?,?)
    ON CONFLICT(case_id) DO UPDATE SET root=excluded.root,state=excluded.state,issues=excluded.issues,job=excluded.job,
      scanned_at=CASE WHEN root=excluded.root THEN coalesce(excluded.scanned_at,scanned_at) ELSE excluded.scanned_at END`)
  const setState=(id,root,status,issues,job)=>update.run(id,root,status,JSON.stringify(issues),job??null,
    status==='complete'||status==='partial'?Date.now():null)
  async function check(row,hook){
    const found=db.prepare("SELECT * FROM scan_file WHERE id=? AND case_id=? AND state='ready'").get(row.id,row.caseId)
    if(!found||found.revision!==row.revision)fail('scan_stale',409)
    try{
      await caseAccess(row.caseId,'view',hook)
      const root=await rootOf(row.caseId,hook)
      if(root!==found.root||(await snapshot(root,found.path,hook.signal)).revision!==row.revision)fail('scan_stale',409)
    }catch(error){hook.signal?.throwIfAborted();fail('scan_unavailable',409)}
  }
  async function scan(item,retry){
    const {id,root,hook}=item,{signal}=hook
    const previous=files(id,root),seen=new Set(),issues=[]
    const valid=async()=>{
      signal.throwIfAborted()
      const current=await rootOf(id,hook)
      signal.throwIfAborted()
      if(current!==root||active.get(id)!==item)fail('scan_root_changed',409)
    }
    const queue=[]
    async function walk(dir,depth){
      if(depth>32){issues.push({path:dir,code:'scan_depth'});return}
      const base=join(root,dir)
      let entries
      try{
        if(await realpath(base)!==base)fail('unsafe_directory',403)
        entries=await readDirectory(base,{withFileTypes:true})
      }catch(error){issues.push({path:dir,code:error.code});return}
      for(const entry of entries){
        signal.throwIfAborted()
        const path=join(dir,entry.name)
        if(excluded(path))continue
        if(entry.isSymbolicLink())issues.push({path,code:'unsafe_link'})
        else if(entry.isDirectory())await walk(path,depth+1)
        else if(entry.isFile())queue.push(path)
      }
    }
    let job
    function start(){
      if(job)return
      job=materials.beginMaterialJob({caseId:id,kind:'source_scan',steps:['scan']}).jobId
      setState(id,root,'running',[],job)
    }
    try{
      await valid()
      const prior=state(id)
      setState(id,root,'running',[])
      await walk('',0)
      const changes=[]
      let pos=0
      const old=new Map(previous.map(f=>[f.path,f]))
      await Promise.all(Array.from({length:3},async()=>{
        while(pos<queue.length){
          const path=queue[pos++]
          seen.add(path)
          try{
            const prior=old.get(path),{revision}=await snapshot(root,path,signal)
            if(!prior||prior.revision!==revision||(prior.state==='failed'&&(retry===true||retry===prior.id)))changes.push({path,revision})
          }catch(error){signal.throwIfAborted();issues.push({path,code:error.code})}
        }
      }))
      const missing=previous.filter(f=>!seen.has(f.path))
      if(changes.length||missing.length||issues.length||prior?.state==='interrupted')start()
      for(const {path,revision} of changes){
        await valid()
        const key='scan-'+hash(JSON.stringify([id,root,path]))
        let state='ready',reason=null,stamp
        try{
          const snap=await snapshot(root,path,signal)
          if(snap.revision!==revision)fail('file_changed',409)
          stamp=snap.stamp
          let parsed
          if(/(?:交付报告|生成报告|法律意见书|deliverable)/i.test(path))state='disabled'
          else if(/\.(mp4|mkv|mov|avi|mp3|wav)$/i.test(path)){state='disabled';reason='video_selection_required'}
          else{
            parsed=await extractOriginal(path,snap.bytes,signal)
            if(parsed.quality==='unsupported')state='unsupported'
            if(parsed.quality==='needsOCR'){state='failed';reason='needsOCR'}
            if(parsed.quality==='empty')reason='empty'
          }
          if(state==='ready'){
            const chunks=parsed.chunks.map(c=>({content:c.content,metadata:{headingPath:c.section,charStart:c.start}}))
            const positions=parsed.chunks.map((c,i)=>({chunkIndex:i,locatorType:c.page?'page':'paragraph',pageNumber:c.page,sheetName:c.sheet,cellRange:c.cell,paragraphIndex:c.paragraph??i,anchorText:c.content.slice(0,100)}))
            await materials.commitIndex({documentId:key,sourceDocumentId:key,caseId:id,title:basename(path),chunks,positions,sourceRevision:revision},
              {signal,readRevision:async()=>{await valid();return (await snapshot(root,path,signal)).revision}})
          }
        }catch(error){
          signal.throwIfAborted()
          if(['material_revision_conflict','file_changed','ENOENT','EPERM','EACCES','unsafe_file'].includes(error.code)){issues.push({path,code:error.code});continue}
          state='failed';reason=error.code||(/encrypted|password/i.test(error.message)?'encrypted':'parse_failed')
        }
        await valid()
        db.prepare('INSERT OR REPLACE INTO scan_file VALUES(?,?,?,?,?,?,?,?)').run(key,id,root,path,revision,stamp??0,state,reason)
      }
      await valid()
      if(!issues.length){
        for(const file of missing){
          try{await lstat(join(root,file.path));issues.push({path:file.path,code:'file_restored'})}
          catch(error){if(error.code!=='ENOENT')issues.push({path:file.path,code:error.code})}
        }
        await valid()
        if(!issues.length&&missing.length){
          db.exec('BEGIN IMMEDIATE')
          try{
            const remove=db.prepare("UPDATE scan_file SET state='deleted' WHERE id=?")
            const retire=db.prepare("UPDATE knowledge_documents SET status='deleted' WHERE id=? AND case_id=?")
            for(const file of missing){remove.run(file.id);retire.run(file.id,id)}
            db.exec('COMMIT')
          }catch(error){db.exec('ROLLBACK');throw error}
        }
      }
      const failed=files(id,root).filter(row=>row.state==='failed')
      const partial=issues.length||failed.length
      if(job){
        if(partial)materials.markJobPartial(job,{code:'scan_incomplete',stage:'scan'})
        else{materials.markStepCompleted(job,'scan',1);materials.completeMaterialJob(job)}
      }
      setState(id,root,partial?'partial':'complete',issues,job||(prior?.root===root?prior.job:null))
    }catch(error){
      if(job)materials.markJobFailed(job,{stage:'scan',code:signal.aborted?'cancelled':error.code||'scan_failed'})
      if(active.get(id)===item)setState(id,root,'failed',[{code:error.code||'scan_failed'}],job)
      throw error
    }
  }
  async function stop(id,reason='closed'){
    const item=active.get(id)
    if(!item)return
    active.delete(id)
    clearTimeout(item.timer)
    item.controller.abort()
    item.watcher?.close()
    try{await item.pending}catch(error){if(error.name!=='AbortError')throw error}
    if(!active.has(id))setState(id,item.root,reason,[],state(id)?.job)
  }
  function enqueue(item,retry){
    item.pending=item.pending.then(()=>scan(item,retry))
    return item.pending
  }
  async function run(id,action,hook,retry){
    try{await caseAccess(id,'edit',hook)}catch(error){if(error.status===403||error.status===404)await stop(id,'unauthorized');throw error}
    if(action==='close'){await stop(id);return {state:'closed'}}
    let root
    try{root=await rootOf(id,hook)}
    catch(error){
      await stop(id,'unavailable')
      return {state:'unavailable',watching:false,issues:[{code:error.code||'root_offline'}],files:[]}
    }
    const existing=active.get(id)
    if(existing&&existing.root!==root)await stop(id,'root_changed')
    if(action==='scan'||action==='retry'){
      while(!active.has(id)&&active.size>=3)await stop(active.keys().next().value,'evicted')
      if(closed)fail('scanner_closed',409)
      let item=active.get(id)
      if(!item){
        const controller=new AbortController()
        item={id,root,controller,hook:{headers:hook.headers,signal:controller.signal},pending:Promise.resolve()}
        const onError=error=>{
          if(active.get(id)!==item)return
          item.controller.abort();item.watcher?.close();clearTimeout(item.timer);active.delete(id)
          setState(id,root,'failed',[{code:error.code||'watch_failed'}],state(id)?.job)
        }
        item.watcher=watch(root,{recursive:true,persistent:false},(_,file)=>{
          if(controller.signal.aborted||file&&excluded(file))return
          const now=Date.now()
          item.first??=now
          clearTimeout(item.timer)
          item.timer=setTimeout(()=>{item.first=null;enqueue(item,false).catch(onError)},Math.max(0,Math.min(300,2000-now+item.first)))
        })
        item.watcher.on('error',onError)
      }
      active.delete(id);active.set(id,item)
      const cancel=()=>item.controller.abort()
      hook.signal?.addEventListener('abort',cancel,{once:true})
      try{hook.signal?.throwIfAborted();await enqueue(item,retry??true)}
      catch(error){if(active.get(id)===item)await stop(id,'failed').catch(reason=>{if(reason!==error)throw reason});throw error}
      finally{hook.signal?.removeEventListener('abort',cancel)}
    }
    hook.signal?.throwIfAborted()
    const row=state(id)
    return {state:row?.root===root?row.state:'idle',watching:active.has(id),job:row?.root===root?row.job:undefined,
      scannedAt:row?.root===root?row.scanned_at:null,
      issues:row?.root===root?JSON.parse(row.issues):[],files:files(id,root).map(({root,...file})=>file)}
  }
  return {check,run,async close(){closed=true;await Promise.all([...active.keys()].map(id=>stop(id)))}}
}
