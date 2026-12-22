'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const cp=require('./download-checkpoint.cjs');
const {DesktopBridgeError}=require('./constants.cjs');

// An explicit user-requested move, not a second download or ZIP assembly.
// Both source and destination remain registered until the new checkpoint is
// durable. A canceled copy keeps its partial destination in the source record.
async function relocateCheckpoint(job,directory,targetName,{restart=false}={}){
 directory=await fs.promises.realpath(directory);
 const target=path.join(directory,targetName);
 const original=job.getCheckpoint();
 if(!original){job.target(target);return;}
 if(restart){job.retainPartial(original);job.checkpoint(null);job.target(target);return;}
 let valid;
 try{valid=await cp.verifyCheckpoint(original,original.sha256);}
 catch{throw new DesktopBridgeError('DOWNLOAD_OLD_DIRECTORY_UNAVAILABLE','原临时文件不可读取；可保留原记录并在新目录重新下载');}
 if(path.dirname(original.path)===directory&&!original.relocation){job.target(target);return;}
 let destination=original.relocation;
 if(destination&&path.dirname(destination.path)!==directory)throw new DesktopBridgeError('DOWNLOAD_RELOCATION_PENDING','上次目录迁移尚未完成，请先恢复该迁移或保留旧记录重新下载');
 if(!destination){
  destination={version:1,path:path.join(directory,`.desktop-helpers-download-${crypto.randomUUID()}.downloading`),identity:null,offset:0,segments:[],sha256:original.sha256,etag:original.etag,total:original.total,progressAt:Date.now()};
  job.checkpoint({...original,relocation:destination});
 }
 let file;
 const proxy={check:()=>job.check(),checkpoint:value=>{destination=value;job.checkpoint({...original,relocation:value});}};
 try{
  if(destination.identity){const offset=await cp.verifyCheckpoint(destination,destination.sha256);destination={...destination,offset,segments:destination.segments.filter(s=>s.end<=offset)};file=await fs.promises.open(destination.path,'r+');await file.truncate(offset);}
  else{file=await fs.promises.open(destination.path,'wx',0o600);destination.identity=cp.identity(await file.stat());proxy.checkpoint(destination);}
  if(destination.offset>valid)throw new DesktopBridgeError('DOWNLOAD_CHECKPOINT_INVALID','迁移检查点超出有效内容');
  let position=destination.offset,last=Date.now();
  job.update({status:'writing',phase:'正在迁移已下载内容'});
  if(position<valid){
   const source=fs.createReadStream(original.path,{start:position,end:valid-1,highWaterMark:256*1024});
   for await(const bytes of source){
    job.check();let used=0;
    while(used<bytes.length){const result=await file.write(bytes,used,bytes.length-used,position);if(!result.bytesWritten)throw new Error('short write');used+=result.bytesWritten;position+=result.bytesWritten;}
    if(position-destination.offset>=cp.BLOCK||Date.now()-last>=5000){await cp.checkpoint(file,destination,proxy);last=Date.now();}
   }
  }
  await cp.checkpoint(file,destination,proxy);await file.close();file=null;
  const expected={...original,path:destination.path,identity:destination.identity,offset:valid,segments:original.segments.filter(s=>s.end<=valid)};
  if(await cp.verifyCheckpoint(expected,original.sha256)!==valid)throw new DesktopBridgeError('DOWNLOAD_CHECKPOINT_INVALID','迁移内容校验失败，原文件仍保留');
  job.check();
  const previous={...original};delete previous.relocation;
  const moved={...destination,sourceToCleanup:previous};
  job.checkpoint(moved);job.target(target);
  if(await cp.removeTree(previous)){delete moved.sourceToCleanup;job.checkpoint(moved);}
 }finally{
  if(file){try{await cp.checkpoint(file,destination,{...proxy,check(){}});}catch{/* Keep the last durable copy intent. */}await file.close().catch(()=>{});}
 }
}
module.exports={relocateCheckpoint};
