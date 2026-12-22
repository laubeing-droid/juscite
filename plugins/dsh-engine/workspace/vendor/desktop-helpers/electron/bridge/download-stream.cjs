"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { DesktopBridgeError, MAX_SAVE_BYTES } = require("./constants.cjs");
const { publishFile } = require("./download-target.cjs");
const cp = require("./download-checkpoint.cjs");
const { downloadFailure } = require("./download-failure.cjs");
const { validateHttpsOssDownloadUrl } = require("./net.cjs");

async function writeDownloadStream(url, target, job, exclusive = false, expectedSha256, options = {}) {
  const fetchFn = typeof options?.fetch === "function" ? options.fetch : (typeof job?.fetch === "function" ? job.fetch : globalThis.fetch);
  const outboundGate = typeof options?.outboundGate === "function" ? options.outboundGate : (typeof job?.outboundGate === "function" ? job.outboundGate : null);
  const assertHopAllowed = async (href) => {
    if (!outboundGate) return;
    const verdict = await outboundGate(href);
    if (verdict === false) {
      throw Object.assign(new DesktopBridgeError("OUTBOUND_DENIED", `下载目标域未授权外发: ${href}`), { code: "OUTBOUND_DENIED", status: 403 });
    }
  };
  const resumable=Boolean(job?.checkpoint && expectedSha256);
  let state=resumable ? job.getCheckpoint() : null;
  const temporary=state?.path ?? path.join(path.dirname(target), `.desktop-helpers-download-${crypto.randomUUID()}.downloading`);
  let offset=0;
  if(state){
    if(!fs.existsSync(temporary)&&state.publishingTarget&&fs.existsSync(state.publishingTarget)){
      if(await cp.digestFile(state.publishingTarget,0,undefined,()=>job.check())!==expectedSha256)throw new DesktopBridgeError('DOWNLOAD_CHECKPOINT_INVALID','已发布文件校验失败');
      job.markPublished();job.target(state.publishingTarget);job.checkpoint(null);return state.publishingTarget;
    }
    offset=await cp.verifyCheckpoint(state,expectedSha256);
    state={...state,offset,segments:state.segments.filter(s=>s.end<=offset)};
  }

  let handle;
  let response;
  let stage="fetch";
  if (expectedSha256 !== undefined && !/^[a-f0-9]{64}$/.test(expectedSha256)) throw new DesktopBridgeError('INVALID_ARGUMENT', '分包完整性摘要无效');
  const hash = expectedSha256 ? crypto.createHash('sha256') : null;
  try {
    if(state&&offset===state.total){
      if(await cp.digestFile(temporary,0,undefined,()=>job.check())!==expectedSha256)throw new DesktopBridgeError('DOWNLOAD_INCOMPLETE','完整性校验失败，请放弃此断点后重试');
      job.update({status:'writing',phase:'正在提交已下载文件',sha256:expectedSha256,receivedBytes:offset,totalBytes:offset});
      const actual=publishFile(temporary,target,job,true);
      for(const orphan of [state.sourceToCleanup,state.relocation])if(orphan&&!await cp.removeTree(orphan))job.retainPartial(orphan);
      job.checkpoint(null);return actual;
    }
    let next = validateHttpsOssDownloadUrl(String(url));
    // Revalidate every redirect: HTTPS must not silently downgrade to an arbitrary scheme, and every hop must pass outboundGate.
    for (let hop = 0; hop < 6; hop++) {
      job?.check();
      await assertHopAllowed(next.href);
      response = await fetchFn(next, { signal: job?.signal, redirect: "manual",
        headers: { 'Accept-Encoding': 'identity', ...(offset ? {Range:`bytes=${offset}-`, 'If-Range':state.etag} : {}) }, });
      if ([301,302,303,307,308].includes(response.status)) {
        const location = response.headers.get("location"); await response.body?.cancel();
        if (!location) throw new DesktopBridgeError("DOWNLOAD_FAILED", "下载重定向无效");
        next = validateHttpsOssDownloadUrl(new URL(location, next).href); continue;
      }
      if ([401,403,410].includes(response.status) && typeof options?.onAuthExpired === "function" && !options._authRefreshed) {
        await response.body?.cancel().catch(() => {});
        const refreshedUrl = await options.onAuthExpired({ url: next.href, status: response.status, signal: job?.signal });
        next = validateHttpsOssDownloadUrl(String(refreshedUrl));
        options = { ...options, _authRefreshed: true };
        continue;
      }
      break;
    }
    if (!response?.ok || !response.body) { await response?.body?.cancel().catch(() => {}); throw Object.assign(new DesktopBridgeError("DOWNLOAD_FAILED", "下载响应失败"), { httpStatus: response?.status }); }
    let total=Number(response.headers.get('content-length'));
    const etag=response.headers.get('etag');
    if(resumable&&response.headers.get('content-encoding'))throw new DesktopBridgeError('DOWNLOAD_FAILED','下载响应不能使用内容压缩');
    if(offset){
      const match=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('content-range')||'');
      if(response.status!==206||!match||Number(match[1])!==offset||Number(match[2])+1!==Number(match[3])||Number(match[3])!==state.total||etag!==state.etag)throw new DesktopBridgeError('DOWNLOAD_SOURCE_CHANGED','续传响应与原文件不一致，未追加任何数据');
      total=Number(match[3]);
    } else if(response.status!==200)throw new DesktopBridgeError('DOWNLOAD_FAILED','下载响应范围无效');
    if(total>MAX_SAVE_BYTES)throw new DesktopBridgeError('FILE_TOO_LARGE','下载文件超过客户端大小限制');
    if(!Number.isSafeInteger(total)||total<=0){if(resumable)throw new DesktopBridgeError('DOWNLOAD_FAILED','下载文件长度无效');total=null;}
    if(resumable&&(!etag||etag.startsWith('W/')))throw new DesktopBridgeError('DOWNLOAD_FAILED','下载服务缺少可靠版本标识');
    job?.update({status:'downloading',phase:offset?'正在继续下载':'下载中',totalBytes:total,receivedBytes:offset});
    if(resumable&&!state){state={version:1,path:temporary,offset:0,segments:[],sha256:expectedSha256,etag,total,progressAt:Date.now(),identity:null};job.checkpoint(state);}
    stage="write";
    handle=await fs.promises.open(temporary,offset||state?.identity?'r+':'wx',0o600);
    if(state){await handle.truncate(offset);state.identity=cp.identity(await handle.stat());job.checkpoint(state);}
    if(offset&&hash){
      for await(const chunk of fs.createReadStream(temporary,{end:offset-1,highWaterMark:256*1024})){job?.check();hash.update(chunk);}
    }
    let checkpointAt=Date.now();
    let received = offset;
    stage="read";
    for await (const chunk of response.body) {
      stage="write";
      job?.check(); received += chunk.byteLength;
      hash?.update(chunk);
      if (received > MAX_SAVE_BYTES) throw new DesktopBridgeError("FILE_TOO_LARGE", "下载文件超过客户端大小限制");
      let offset = 0;
      while (offset < chunk.byteLength) { const { bytesWritten } = await handle.write(chunk, offset, chunk.byteLength-offset, received-chunk.byteLength+offset); if (!bytesWritten) throw new Error("short write"); offset += bytesWritten; }
      job?.update({ receivedBytes: received });
      if(state&&(received-state.offset>=cp.BLOCK||Date.now()-checkpointAt>=5000)){await cp.checkpoint(handle,state,job);checkpointAt=Date.now();}
      stage="read";
    }
    if (total !== null && !response.headers.get("content-encoding") && received !== total) throw new DesktopBridgeError("DOWNLOAD_INCOMPLETE", "下载文件不完整");
    if (hash && hash.digest('hex') !== expectedSha256) throw new DesktopBridgeError('DOWNLOAD_INCOMPLETE', '分包完整性校验失败，请重试此分包');
    stage="write";
    job?.check(); job?.update({ status: "writing", phase: "正在保存" });
    if(state)await cp.checkpoint(handle,state,job);
    await handle.sync(); await handle.close(); handle = null;
    job?.check();
    // Publication is synchronous after the cancellation fence; no partially written target.
    job?.update({sha256:expectedSha256 ?? null});
    const actual=publishFile(temporary,target,job,true);
    if(state){try{
      for(const orphan of [state.sourceToCleanup,state.relocation])if(orphan){
        if(!await cp.removeTree(orphan))job.retainPartial(orphan);
      }
      job.checkpoint(null);
    }catch{job.update({phase:'已保存，断点清理待重试',cleanupPending:true});}}
    return actual;
  } catch(error) {
    if(error&&typeof error==='object')error.downloadFailure=downloadFailure({code:error.code,status:error.httpStatus??error.status,cause:error.cause,name:error.name},stage);
    throw error;
  } finally {
    if(handle&&state){try{await cp.checkpoint(handle,state,{...job,check(){}});}catch{/* Preserve the last durable checkpoint. */}}
    await handle?.close().catch(()=>{});
    await response?.body?.cancel?.().catch(()=>{});
    if(!resumable)await fs.promises.rm(temporary,{force:true}).catch(()=>{});
  }
}
async function writeGeneratedFile(data, target, job) {
  const temporary = path.join(path.dirname(target), `.desktop-helpers-download-${crypto.randomUUID()}.part`);
  try {
    // 本地生成字节直接保存；远端分包摘要只在 writeDownloadStream 中校验。
    job?.check(); job?.update({ status: "writing", phase: "正在保存", totalBytes: data.length });
    await fs.promises.writeFile(temporary, data, { flag: "wx", mode: 0o600 });
    job?.check(); const actual = publishFile(temporary, target, job); job?.update({ receivedBytes: data.length }); return actual;
  } finally { await fs.promises.rm(temporary, { force: true }).catch(() => {}); }
}
module.exports = { writeDownloadStream, writeGeneratedFile };
