import {randomBytes,randomUUID,createHash} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'

const digest=value=>createHash('sha256').update(value).digest('hex')
const secret=()=>randomBytes(32).toString('base64url')
const fail=(message,status=400)=>{throw Object.assign(Error(message),{status})}

export function createShareDownloadService({dbFile,readCopy,canRedeem,now=Date.now}) {
  const db=new DatabaseSync(dbFile)
  db.exec(`PRAGMA busy_timeout=4000;
    CREATE TABLE IF NOT EXISTS download_tokens(
      id TEXT PRIMARY KEY,fileFid TEXT,fileName TEXT,tokenHash TEXT UNIQUE,
      expiresAt INTEGER,revokedAt INTEGER,createdBy TEXT,createdAt INTEGER,copy BLOB,usedAt INTEGER)`)
  const previews=new Map()
  function clear(){
    for(const [id,row] of previews)if(row.deadline<=now())previews.delete(id)
    db.prepare('UPDATE download_tokens SET copy=NULL WHERE expiresAt<=? AND copy IS NOT NULL').run(now())
  }
  function preview(actor,fileFid){
    clear()
    if(typeof fileFid!=='string'||!fileFid)fail('share_no_confirmed_copy',409)
    const {fileName,bytes}=readCopy(fileFid,actor)
    const previewId=randomUUID()
    previews.set(previewId,{actor,fileFid,version:digest(bytes),deadline:now()+300000})
    return {previewId,fileName,base64:bytes.toString('base64')}
  }
  function issue(actor,{previewId,confirmed,ttlMinutes}){
    clear()
    const pending=previews.get(previewId)
    if(!pending||pending.actor!==actor||confirmed!==true)fail('share_no_confirmed_copy',409)
    if(!Number.isSafeInteger(ttlMinutes)||ttlMinutes<1||ttlMinutes>1440)fail('share_expiry_invalid')
    const {fileName,bytes}=readCopy(pending.fileFid,actor)
    if(digest(bytes)!==pending.version)fail('share_copy_changed',409)
    const token=secret(),id=randomUUID(),expiresAt=now()+ttlMinutes*60000
    db.prepare(`INSERT INTO download_tokens(id,fileFid,fileName,tokenHash,expiresAt,createdBy,createdAt,copy)
      VALUES(?,?,?,?,?,?,?,?)`).run(id,pending.fileFid,fileName,digest(token),expiresAt,actor,now(),bytes)
    previews.delete(previewId)
    return {id,fileName,expiresAt,url:'/share/download/'+token}
  }
  function verify(token){
    clear()
    const tokenHash=digest(token)
    const row=db.prepare(`SELECT id,createdBy FROM download_tokens WHERE tokenHash=? AND expiresAt>?
      AND revokedAt IS NULL AND usedAt IS NULL AND copy IS NOT NULL`).get(tokenHash,now())
    if(!row)fail('share_download_unavailable',404)
    if(canRedeem(row.createdBy)!==true){
      revoke(row.createdBy,row.id)
      fail('share_download_unavailable',404)
    }
    const copy=db.prepare(`UPDATE download_tokens SET usedAt=? WHERE tokenHash=? AND expiresAt>?
      AND revokedAt IS NULL AND usedAt IS NULL AND copy IS NOT NULL RETURNING fileName,copy`)
      .get(now(),tokenHash,now())
    if(!copy)fail('share_download_unavailable',404)
    db.prepare('UPDATE download_tokens SET copy=NULL WHERE id=?').run(row.id)
    return copy
  }
  function revoke(actor,id){
    if(!db.prepare('UPDATE download_tokens SET revokedAt=?,copy=NULL WHERE id=? AND createdBy=?')
      .run(now(),id,actor).changes)fail('share_download_unavailable',404)
    return {id,revoked:true}
  }
  function withdraw(actor){
    db.prepare('UPDATE download_tokens SET revokedAt=?,copy=NULL WHERE createdBy=? AND revokedAt IS NULL AND usedAt IS NULL').run(now(),actor)
    for(const [id,row] of previews)if(row.actor===actor)previews.delete(id)
  }
  function list(actor){
    clear()
    return db.prepare('SELECT id,fileName,createdAt,expiresAt,revokedAt,usedAt FROM download_tokens WHERE createdBy=? ORDER BY createdAt DESC').all(actor)
  }
  return {preview,issue,revoke,verify,withdraw,list,close:()=>db.close()}
}
