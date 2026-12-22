'use strict';
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {DesktopBridgeError}=require('./constants.cjs');
const BLOCK=8*1024*1024;
const RETENTION=7*24*60*60*1000;
function identity(stat){return `${stat.dev}:${stat.ino}`;}
async function digestFile(file, start=0, end, check=()=>{}){
 const hash=crypto.createHash('sha256');
 if(end!==undefined&&end===start)return hash.digest('hex');
 const source=fs.createReadStream(file,{start,...(end===undefined?{}:{end:end-1}),highWaterMark:256*1024});
 for await(const chunk of source){check();hash.update(chunk);}return hash.digest('hex');
}
async function verifyCheckpoint(c,expected){
 if(!c||c.version!==1||c.sha256!==expected||!path.isAbsolute(c.path)||!Number.isSafeInteger(c.offset)||c.offset<0||!Array.isArray(c.segments))throw new DesktopBridgeError('DOWNLOAD_CHECKPOINT_INVALID','下载断点无效，请重新下载');
 const stat=await fs.promises.lstat(c.path);
 if(!stat.isFile()||stat.isSymbolicLink()||identity(stat)!==c.identity||stat.size<c.offset)throw new DesktopBridgeError('DOWNLOAD_CHECKPOINT_INVALID','临时文件已变化，请重新下载');
 let offset=0;
 for(const segment of c.segments){
  if(segment.start!==offset||!Number.isSafeInteger(segment.end)||segment.end<=offset||segment.end>c.offset||!/^[a-f0-9]{64}$/.test(segment.sha256))break;
  if(await digestFile(c.path,offset,segment.end)!==segment.sha256)break;
  offset=segment.end;
 }
 return offset;
}
async function checkpoint(handle,c,job){
 await handle.sync();
 const stat=await handle.stat();
 const end=stat.size;
 if(end>c.offset){c.segments.push({start:c.offset,end,sha256:await digestFile(c.path,c.offset,end,()=>job.check())});c.offset=end;c.progressAt=Date.now();}
 c.identity=identity(stat);job.checkpoint({...c,segments:[...c.segments]});
}
async function removeOwned(c){
 if(!c?.identity||!c.path)return false;
 try{
  const stat=await fs.promises.lstat(c.path);
  if(!stat.isFile()||stat.isSymbolicLink()||identity(stat)!==c.identity||stat.size<c.offset)return false;
  if(await verifyCheckpoint(c,c.sha256)!==c.offset)return false;
  await fs.promises.unlink(c.path);return true;
 }catch(error){if(error.code==='ENOENT'){try{const parent=await fs.promises.stat(path.dirname(c.path));return String(parent.dev)===c.identity.split(':')[0];}catch{return false;}}throw error;}
}
async function removeTree(c){
 if(!c)return true;
 if(!await removeTree(c.relocation)||!await removeTree(c.sourceToCleanup))return false;
 return removeOwned(c);
}
module.exports={BLOCK,RETENTION,identity,digestFile,verifyCheckpoint,checkpoint,removeOwned,removeTree};
