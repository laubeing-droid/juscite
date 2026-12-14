import {randomUUID} from 'node:crypto'
import {reject} from './communication.js'

export function mountCaseAnalysis({comms}){
  const {db,cases}=comms
  db.exec(`CREATE TABLE IF NOT EXISTS case_analysis_runs(
    id TEXT PRIMARY KEY, case_id TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'prepared',
    input_key TEXT NOT NULL, input_refs_json TEXT NOT NULL DEFAULT '{}',payload_json TEXT NOT NULL DEFAULT '{}',
    error_code TEXT NOT NULL DEFAULT '',attempts INTEGER NOT NULL DEFAULT 0,
    thread_id TEXT NOT NULL DEFAULT '',turn_id TEXT NOT NULL DEFAULT '',revision INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS case_analysis_runs_unique ON case_analysis_runs(case_id,kind,input_key)`)
  comms.route('/materials/read-error','POST',async({caseId,area},actor,signal)=>{
    if(typeof caseId!=='string'||!caseId.trim()||!['catalog','pages','evidence'].includes(area))reject('invalid_area','须指定案件和有效证据区')
    await comms.access.must(caseId,'view')
    signal.throwIfAborted()
    const id=randomUUID(),now=Date.now()
    db.exec('BEGIN IMMEDIATE')
    try{
      db.prepare(`INSERT INTO case_analysis_runs
        (id,case_id,kind,status,input_key,input_refs_json,payload_json,error_code,created_at,updated_at)
        VALUES(?,?,'evidence_read','failed',?,?,?,'evidence_read_failed',?,?)`)
        .run(id,caseId,id,JSON.stringify({area}),JSON.stringify({actor:actor.principalId}),now,now)
      cases.appendAudit('evidence_read_failed',caseId,{area,id,actor:actor.principalId})
      db.exec('COMMIT')
      return {id}
    }catch(e){db.exec('ROLLBACK');throw e}
  })
}
