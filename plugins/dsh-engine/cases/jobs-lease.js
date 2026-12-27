import {randomUUID} from 'node:crypto'
import {runImmediate} from './lib/materials/tx.js'

const owners={
  'tabular.generate':'docs','rag.index':'knowledge','document.artifact.cleanup':'docs',
  'drive.storage.reconcile':'workspace','health.check':'runtime','health.cleanup':'runtime','email.template':'cases/mail'
}
const lost={ok:false,reason:'lease_lost'}

const getJob=(db,id)=>db.prepare('SELECT * FROM case_jobs WHERE id=?').get(id)
const countJobs=(db,resourceClass='review-model')=>db.prepare("SELECT count(*) FILTER(WHERE status='running') running,count(*) FILTER(WHERE status='queued') queued FROM case_jobs WHERE resource_class=?").get(resourceClass)

function recoverExpiredJobs(db,clock){
  const now=clock()
  return db.prepare("UPDATE case_jobs SET status='interrupted',error='上次进程中断，租约过期未续',updated_at=?,lease_owner=NULL,lease_until=NULL WHERE status='running' AND lease_until<=?").run(now,now).changes
}

function enqueueJob(s,{kind,resourceClass='review-model',id=randomUUID(),payload={},idempotencyKey=null,maxAttempts=3,maxAdmitted=4,resume=false}){
  if(kind!=='compliance.run'||resourceClass!=='review-model')return {rejected:'unsupported_kind',owner:Object.hasOwn(owners,kind)?owners[kind]:null}
  return runImmediate(s.db,()=>{
    recoverExpiredJobs(s.db,s.clock)
    const prior=idempotencyKey===null?null:s.db.prepare('SELECT * FROM case_jobs WHERE idempotency_key=?').get(idempotencyKey)
    if(prior&&(!resume||!['interrupted','failed','cancelled'].includes(prior.status)))return {job:prior,created:false}
    const count=countJobs(s.db,resourceClass)
    if(count.running+count.queued>=maxAdmitted)return {rejected:'admission_full',...count}
    const now=s.clock()
    if(prior){
      s.db.prepare("UPDATE case_jobs SET status='queued',error='',max_attempts=attempts+?,updated_at=? WHERE id=?").run(maxAttempts,now,prior.id)
      return {job:getJob(s.db,prior.id),created:false}
    }
    s.db.prepare('INSERT INTO case_jobs(id,kind,resource_class,payload_json,idempotency_key,max_attempts,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)')
      .run(id,kind,resourceClass,JSON.stringify(payload),idempotencyKey,maxAttempts,now,now)
    return {job:getJob(s.db,id),created:true}
  })
}

function claimJob(s,{resourceClasses=['review-model'],maxRunning=2,maxAdmitted=4,leaseMs=30000,id=null}={}){
  return runImmediate(s.db,()=>{
    recoverExpiredJobs(s.db,s.clock)
    if(!resourceClasses.includes('review-model'))return {job:null}
    const count=countJobs(s.db)
    if(count.running>=maxAdmitted)return {rejected:'admission_full',...count}
    if(count.running>=maxRunning)return {rejected:'concurrency_full',...count}
    const now=s.clock()
    const job=s.db.prepare("UPDATE case_jobs SET status='running',attempts=attempts+1,lease_owner=?,lease_until=?,lease_ms=?,updated_at=? WHERE id=(SELECT id FROM case_jobs WHERE resource_class='review-model' AND status='queued' AND (? IS NULL OR id=?) ORDER BY created_at,id LIMIT 1) RETURNING *")
      .get(s.owner,now+leaseMs,leaseMs,now,id,id)
    return {job:job??null}
  })
}

function finishJob(s,id,status,error,result,attempt){
  const now=s.clock()
  const row=s.db.prepare("UPDATE case_jobs SET status=CASE WHEN ?='retry' THEN CASE WHEN attempts<max_attempts THEN 'queued' ELSE 'failed' END ELSE ? END,error=?,result_json=?,lease_owner=NULL,lease_until=NULL,updated_at=? WHERE id=? AND status='running' AND lease_owner=? AND lease_until>? AND attempts=COALESCE(?,attempts) RETURNING status")
    .get(status,status,error,result,now,id,s.owner,now,attempt??null)
  return row?{ok:true,status:row.status}:lost
}

export function createJobsLease(db,{workerId='cases-worker',clock=Date.now}={}){
  const s={db,clock,owner:workerId+':'+randomUUID()}
  db.exec("CREATE TABLE IF NOT EXISTS case_jobs(id TEXT PRIMARY KEY,kind TEXT NOT NULL,resource_class TEXT NOT NULL DEFAULT 'review-model',payload_json TEXT NOT NULL DEFAULT '{}',idempotency_key TEXT UNIQUE,lease_owner TEXT,lease_until INTEGER,lease_ms INTEGER,status TEXT NOT NULL DEFAULT 'queued',error TEXT NOT NULL DEFAULT '',result_json TEXT,attempts INTEGER NOT NULL DEFAULT 0,max_attempts INTEGER NOT NULL DEFAULT 3,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL); CREATE INDEX IF NOT EXISTS case_jobs_claim ON case_jobs(status,resource_class,created_at)")
  recoverExpiredJobs(db,clock)
  return {
    enqueue:opts=>enqueueJob(s,opts),
    claim:opts=>claimJob(s,opts),
    renew:(id,attempt)=>{
      const now=clock()
      return db.prepare("UPDATE case_jobs SET lease_until=?+lease_ms,updated_at=? WHERE id=? AND status='running' AND lease_owner=? AND lease_until>? AND attempts=COALESCE(?,attempts)")
        .run(now,now,id,s.owner,now,attempt??null).changes?{ok:true}:lost
    },
    recoverExpired:()=>recoverExpiredJobs(db,clock),
    get:id=>getJob(db,id),
    counts:rc=>countJobs(db,rc),
    owns:(id,attempt)=>{
      const job=getJob(db,id)
      return job?.lease_owner===s.owner&&job.status==='running'&&job.lease_until>clock()&&(attempt===undefined||job.attempts===attempt)
    },
    complete:(id,result,attempt)=>finishJob(s,id,'completed','',result,attempt),
    fail:(id,error,attempt,retry=true)=>finishJob(s,id,retry?'retry':'failed',error,null,attempt)
  }
}
