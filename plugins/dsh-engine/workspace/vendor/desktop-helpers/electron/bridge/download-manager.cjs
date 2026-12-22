"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const checkpointTools = require("./download-checkpoint.cjs");
const { fileIdentity } = require("./download-target.cjs");
const { DesktopBridgeError } = require("./constants.cjs");
const ACTIVE = new Set(["preparing", "generating", "downloading", "writing", "cancelling"]);
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const instances = new WeakMap();

class DownloadManager {
  constructor({ directory, safeStorage, openPath, showItemInFolder, now = Date.now }) {
    this.directory = directory; this.safeStorage = safeStorage; this.openPath = openPath;
    this.showItemInFolder = showItemInFolder; this.now = now;
    this.scope = null; this.records = new Map(); this.running = new Map(); this.warning = ""; this.historyReadable = true;
    this.cleanupTimer=setInterval(()=>void this.cleanupPartials().catch(()=>{this.warning="临时文件清理待重试";}),60*60*1000);this.cleanupTimer.unref();
  }
  canEncrypt() {
    if (!this.safeStorage?.isEncryptionAvailable()) return false;
    if (process.platform !== "linux") return true;
    const backend = this.safeStorage.getSelectedStorageBackend?.();
    return Boolean(backend && backend !== "basic_text" && backend !== "unknown");
  }
  filePath() { return path.join(this.directory, crypto.createHash("sha256").update(this.scope).digest("hex") + ".enc"); }
  persist() {
    if (!this.scope || !this.historyReadable) return false;
    if (!this.canEncrypt()) { this.warning = "系统安全密钥不可用，下载记录仅在内存保留，未写入明文"; return false; }
    try {
      fs.mkdirSync(this.directory, { recursive: true, mode: 0o700 });
      const data = this.safeStorage.encryptString(JSON.stringify([...this.records.values()]));
      const file = this.filePath(); const temporary = file + ".tmp";
      const fd=fs.openSync(temporary,"w",0o600);try{fs.writeFileSync(fd,data);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}fs.renameSync(temporary,file);return true;
    } catch { this.warning = "下载历史加密保存失败，本次记录仅在内存保留"; return false; }
  }
  async setScope(scope) {
    if (scope !== null && (typeof scope !== "string" || scope.length > 1024)) throw new DesktopBridgeError("INVALID_ARGUMENT", "下载账户身份无效");
    if (scope === this.scope) return;
    await Promise.allSettled([...this.running.entries()].map(async([id,run])=>{
      if(run.controller)await this.cancel(id);
      else {this.running.delete(id);this.update(id,{status:'interrupted',phase:'账号已切换，服务端文件准备未取消'});}
    }));
    this.persist(); this.scope = scope; this.records.clear(); this.running.clear(); this.warning = ""; this.historyReadable = true;
    if (!scope) return;
    if (!this.canEncrypt()) { this.persist(); this.historyReadable = false; return; }
    try {
      const data = JSON.parse(this.safeStorage.decryptString(fs.readFileSync(this.filePath())));
      if (!Array.isArray(data)) throw new Error("invalid history");
      for (const row of data) {
        if (!row || typeof row.id !== "string" || typeof row.fileName !== "string" || !Number.isFinite(row.updatedAt) || (row.updatedAt < this.now() - RETENTION_MS && !row.checkpoint && !row.retainedPartials?.length)) continue;
        if (ACTIVE.has(row.status)) { row.status = "interrupted"; row.phase = "客户端退出，任务已中断"; }
        this.records.set(row.id, row);
      }
    } catch (error) { if (error.code !== "ENOENT") { this.historyReadable = false; this.warning = "加密下载历史无法读取，已保留原文件；新记录仅在内存保留"; } }
    this.persist();
    await this.cleanupPartials();
  }
  create(fileName, cancelExternal, remote) {
    if (remote && (!this.canEncrypt() || !this.historyReadable)) throw new DesktopBridgeError("DOWNLOAD_STORAGE_UNAVAILABLE", "本机保存意图无法持久化，请修复下载历史后重试");
    if (!this.scope) throw new DesktopBridgeError("DOWNLOAD_SESSION_REQUIRED", "登录状态尚未就绪，请稍后重试");
    if (typeof fileName !== "string" || !fileName.trim() || /[\x00-\x1f\\/]/.test(fileName) || Buffer.byteLength(fileName) > 255) throw new DesktopBridgeError("INVALID_ARGUMENT", "下载文件名称无效");
    const id = crypto.randomUUID();
    if (remote && (!/^[a-zA-Z0-9_-]{1,128}$/.test(remote.operationId || ""))) throw new DesktopBridgeError("INVALID_ARGUMENT", "导出任务身份无效");
    this.records.set(id, { id, fileName, ...(remote ? { remote: { operationId: remote.operationId } } : {}), status: "preparing", phase: "准备中", receivedBytes: 0, totalBytes: null, createdAt: this.now(), updatedAt: this.now() });
    if (cancelExternal) this.running.set(id, { cancelExternal });
    if (!this.persist() && remote) {
      this.records.delete(id); this.running.delete(id);
      throw new DesktopBridgeError("DOWNLOAD_STORAGE_UNAVAILABLE", "本机保存意图未能落盘，未开始创建导出任务");
    }
    return id;
  }
  setExportPart(id, source) {
    if (!source || !/^[a-f0-9-]{36}$/i.test(source.taskId || '') || !Number.isSafeInteger(source.partIndex) || source.partIndex < 0) {
      throw new DesktopBridgeError('INVALID_ARGUMENT', '分包来源身份无效');
    }
    const current=this.record(id);
    if(current.checkpoint&&current.exportPart&&(current.exportPart.taskId!==source.taskId||current.exportPart.partIndex!==source.partIndex))throw new DesktopBridgeError('DOWNLOAD_SOURCE_CHANGED','不能用另一份成果续传旧文件');
    this.update(id, { exportPart: { taskId: source.taskId, partIndex: source.partIndex } });
  }
  completeGeneration(id, count) {
    const row = this.record(id);
    if (!Number.isSafeInteger(count) || count < 1 || count > 10000 || !row.remote) throw new DesktopBridgeError('INVALID_ARGUMENT', '分包生成结果无效');
    if ((!ACTIVE.has(row.status)&&!['interrupted','completed'].includes(row.status)) || row.status === 'cancelling') throw new DesktopBridgeError('USER_CANCELLED', '导出已取消');
    this.running.delete(id);
    this.update(id, { status: 'completed', phase: `已生成${count}个分包，请在分包条目查看保存结果`, remoteTerminal: true, partCount:count });
    if(row.remote.taskId){this.summarize(row.remote.taskId);this.persist();}
  }
  record(id) {
    const row = this.records.get(id);
    if (!row) throw new DesktopBridgeError("DOWNLOAD_NOT_FOUND", "下载条目不存在或不属于当前用户");
    return row;
  }
  update(id, patch, persist = true) {
    const row = this.record(id); Object.assign(row, patch, { updatedAt: this.now() });
    if(row.exportPart&&(patch.status||patch.exportPart))this.summarize(row.exportPart.taskId);
    if (persist) this.persist(); return row;
  }
  summarize(taskId){
    const parent=[...this.records.values()].find(row=>row.remote?.taskId===taskId&&row.partCount);
    if(!parent)return;
    const saved=new Set();let active=false;
    for(const row of this.records.values())if(row.exportPart?.taskId===taskId){
      if(row.status==='completed'&&row.targetPath)saved.add(row.exportPart.partIndex);
      if(ACTIVE.has(row.status))active=true;
    }
    const count=Math.min(saved.size,parent.partCount);
    parent.phase=count===parent.partCount?`已保存 ${count} 个文件`:`已保存 ${count}/${parent.partCount} 个文件，${active?'正在保存':`${parent.partCount-count} 个待继续`}`;
    parent.savedCount=count;parent.localComplete=count===parent.partCount;parent.updatedAt=this.now();
  }
  list() {
    let removed = false;
    for (const row of this.records.values()) if (!ACTIVE.has(row.status) && !row.checkpoint && !row.retainedPartials?.length && row.updatedAt < this.now() - RETENTION_MS) { this.records.delete(row.id); removed = true; }
    if (removed) this.persist();
    return { warning: this.warning, items: [...this.records.values()].filter(row=>!row.hidden).sort((a, b) => b.createdAt - a.createdAt).map(({ targetPath, checkpoint, retainedPartials, ...row }) => ({ ...row, resumable:Boolean(checkpoint), partialExpiresAt:checkpoint ? checkpoint.progressAt+checkpointTools.RETENTION : null, canOpen: row.status === "completed" && Boolean(targetPath) })) };
  }
  async run(fileName, work, existingId, finishStatus = "completed") {
    const id = existingId || this.create(fileName);
    const row = this.record(id);
    if (this.running.get(id)?.controller || row.status === "cancelling" || ["completed","cancelled"].includes(row.status)) throw new DesktopBridgeError("USER_CANCELLED", "下载任务不可重复启动");
    this.update(id, { fileName, status:"preparing" });
    const controller = new AbortController();
    let resolveDone;
    const done = new Promise((resolve) => { resolveDone = resolve; });
    const ownership = { controller, done, published: false };
    this.running.set(id, ownership);
    const job = { id,
      getCheckpoint:()=>this.record(id).checkpoint ?? null,
      retainPartial:(value)=>{const row=this.record(id);row.retainedPartials=[...(row.retainedPartials??[]),value];if(!this.persist())throw new DesktopBridgeError('DOWNLOAD_STORAGE_UNAVAILABLE','临时文件归属记录无法保存');},
      checkpoint:(value)=>{if(!this.canEncrypt()||!this.historyReadable)throw new DesktopBridgeError('DOWNLOAD_STORAGE_UNAVAILABLE','安全存储不可用，无法启用持久续传');this.record(id).checkpoint=value;if(!this.persist())throw new DesktopBridgeError('DOWNLOAD_STORAGE_UNAVAILABLE','下载断点无法安全保存');},
      beforePublish:(_temporary,target)=>{const c=this.record(id).checkpoint;if(c)job.checkpoint({...c,publishingTarget:target});},
      signal: controller.signal, expectedTarget: undefined,
      markPublished: () => { ownership.published = true; },
      check: () => { if (controller.signal.aborted) throw new DesktopBridgeError("USER_CANCELLED", "用户取消下载"); },
      update: (patch, persist = false) => { if (!controller.signal.aborted) this.update(id, patch, persist); },
      target: (targetPath) => { job.check(); job.expectedTarget = fileIdentity(targetPath); this.update(id, { targetPath, fileName: path.basename(targetPath) }); },
    };
    try {
      const result = await work(job);
      job.check(); this.update(id, { status: finishStatus, phase: finishStatus === "paused" ? "保存目录已更新，可继续下载" : "已完成" }); return result;
    } catch (error) {
      const cancelled = controller.signal.aborted || error.code === "USER_CANCELLED";
      const fileErrors = { ENOSPC: "磁盘空间不足，请更换目录或清理空间", EACCES: "下载目录不可写，请选择有写入权限的目录", EPERM: "下载目录不可写，请选择有写入权限的目录", ENOENT: "下载目录已失效，请重新选择目录" };
      const message = fileErrors[error.code] || (error instanceof DesktopBridgeError ? error.message : "下载或生成失败，请重试");
      this.update(id, { status: cancelled ? "cancelled" : "failed", phase: cancelled ? "已取消" : message });
      if (cancelled) throw new DesktopBridgeError("USER_CANCELLED", "用户取消下载");
      if (fileErrors[error.code]) {const mapped=new DesktopBridgeError("DOWNLOAD_WRITE_FAILED",message);mapped.downloadFailure=error.downloadFailure;throw mapped;}
      throw error;
    } finally { this.running.delete(id); resolveDone(); }
  }
  updateExternalPhase(id, phase) {
    const row = this.record(id);
    if (!this.running.get(id)?.cancelExternal || !["preparing", "generating"].includes(row.status)) return;
    this.update(id, { status: "generating", phase });
  }
  linkRemote(id, taskId) {
    const row = this.record(id);
    if (!row.remote || !/^[a-zA-Z0-9_-]{1,128}$/.test(taskId)) throw new DesktopBridgeError("INVALID_ARGUMENT", "导出任务身份无效");
    const other = [...this.records.values()].find(candidate => candidate.id !== id && candidate.remote?.taskId === taskId && !['cancelled','failed'].includes(candidate.status) &&
      (ACTIVE.has(candidate.status) || candidate.status === 'interrupted' ||
       (candidate.partCount && [...this.records.values()].some(child => child.exportPart?.taskId === taskId && ACTIVE.has(child.status)))));
    this.update(id, { remote: { ...row.remote, taskId } }, false);
    if (other) {
      this.update(id, {status:'cancelled',remoteTerminal:true,joinedDownloadId:other.id,phase:'已合并到本机已有保存任务'}, false);
      this.running.delete(id);
    }
    if (!this.persist()) throw new DesktopBridgeError("DOWNLOAD_STORAGE_UNAVAILABLE", "任务绑定未能落盘，已保留操作身份用于恢复");
    return other ? {joinedDownloadId:other.id} : {};
  }
  reconcile(id, running, phase) {
    const row = this.record(id);
    if (!row.remote || row.remoteTerminal || !["interrupted", "generating", "preparing"].includes(row.status) || this.running.get(id)?.controller) return;
    if (!this.running.has(id) && running) this.running.set(id, { cancelExternal: () => this.externalCancelForId(id) });
    if (!running) this.running.delete(id);
    this.update(id, { status: running ? "generating" : "interrupted", phase, remoteTerminal: !running });
  }
  finishExternal(id, status) {
    const row = this.record(id);
    if (!this.running.get(id)?.cancelExternal || !ACTIVE.has(row.status)) return;
    if (!["cancelled", "failed", "interrupted"].includes(status)) throw new DesktopBridgeError("INVALID_ARGUMENT", "生成任务终态无效");
    this.update(id, { status, phase: status === "cancelled" ? "已取消" : "生成未完成" }); this.running.delete(id);
  }
  async cancel(id) {
    const row = this.record(id);
    if (!ACTIVE.has(row.status) && !(row.remote && !row.remoteTerminal && row.status === "interrupted")) return;
    if (!this.running.has(id) && row.remote && this.externalCancelForId) this.running.set(id, { cancelExternal: () => this.externalCancelForId(id) });
    const run = this.running.get(id);
    if (run?.published) { await run.done; return; }
    this.update(id, { status: "cancelling", phase: "正在取消" });
    if (run?.cancelExternal) {
      try { await run.cancelExternal(); }
      catch { this.update(id, { phase: "取消待确认" }); throw new DesktopBridgeError("DOWNLOAD_CANCEL_PENDING", "取消待确认，请保持客户端打开后重试"); }
    } else if (run?.controller) { run.controller.abort(); await run.done; }
    else this.update(id, { status: "cancelled", phase: "已取消" });
  }
  async remove(id) {
    await this.cancel(id);
    if (ACTIVE.has(this.record(id).status)) throw new DesktopBridgeError("DOWNLOAD_CANCEL_PENDING", "任务仍在取消中");
    if(this.record(id).checkpoint || this.record(id).retainedPartials?.length){this.update(id,{hidden:true});return;}
    this.records.delete(id); this.persist();
  }
  async clear(mode) {
    if (mode !== "completed" && mode !== "all") throw new DesktopBridgeError("INVALID_ARGUMENT", "清空方式无效");
    for (const row of [...this.records.values()]) {
      if (mode === "completed" && (row.status !== "completed" || (row.partCount && !row.localComplete))) continue;
      await this.remove(row.id);
    }
  }
  async pause(id){
    if(!this.running.get(id)?.controller)throw new DesktopBridgeError('INVALID_ARGUMENT','只能暂停本地文件传输');
    await this.cancel(id);this.update(id,{status:'paused',phase:'已暂停，可继续下载'});
  }
  prepareResume(id){
    const row=this.record(id);
    if(this.running.has(id)||!['failed','cancelled','interrupted','paused'].includes(row.status)||!row.exportPart)throw new DesktopBridgeError('INVALID_ARGUMENT','该下载不可继续');
    this.update(id,{status:'preparing',phase:'正在恢复下载'});
  }
  async cleanupPartials(){
    for(const row of [...this.records.values()]){
      if(this.running.has(row.id))continue;
      const removeTree=async(c,expiredOnly=true)=>{
        if(!c)return true;
        if(expiredOnly&&this.now()-c.progressAt<checkpointTools.RETENTION)return false;
        const nested=await removeTree(c.relocation,expiredOnly)&&await removeTree(c.sourceToCleanup,expiredOnly);
        return nested&&await checkpointTools.removeOwned(c);
      };
      const retained=[];
      for(const c of row.retainedPartials??[])if(!await removeTree(c))retained.push(c);
      row.retainedPartials=retained;
      const c=row.checkpoint;
      if(c&&this.now()-c.progressAt>=checkpointTools.RETENTION){
        if(await removeTree(c)){row.checkpoint=null;row.phase='未完成临时文件已到期清理';}
        else {row.cleanupPending=true;row.hidden=false;row.phase='临时文件清理待核查，归属记录已保留';}
      }
      if(row.hidden&&!row.checkpoint&&!retained.length)this.records.delete(row.id);
    }
    this.persist();
  }
  async discard(id){
    await this.cancel(id);const row=this.record(id);
    const remove=async(c)=>!c||await remove(c.relocation)&&await remove(c.sourceToCleanup)&&await checkpointTools.removeOwned(c);
    const all=[row.checkpoint,...(row.retainedPartials??[])];
    for(const c of all)if(!await remove(c))throw new DesktopBridgeError('DOWNLOAD_CHECKPOINT_INVALID','临时文件身份已变化，未执行删除');
    row.checkpoint=null;this.records.delete(id);this.persist();
  }
  settings(){
    if(!this.scope||!this.canEncrypt())return {directory:null,askEach:false};
    try{return JSON.parse(this.safeStorage.decryptString(fs.readFileSync(this.filePath()+'.settings')));}
    catch(error){if(error.code==='ENOENT')return {directory:null,askEach:false};throw new DesktopBridgeError('DOWNLOAD_STORAGE_UNAVAILABLE','保存目录配置不可读取');}
  }
  setDirectory(directory,askEach=false){
    if(!this.scope||!this.canEncrypt()||!path.isAbsolute(directory))throw new DesktopBridgeError('DOWNLOAD_STORAGE_UNAVAILABLE','默认目录无法安全保存');
    const value={directory,askEach:askEach===true};fs.mkdirSync(this.directory,{recursive:true,mode:0o700});
    const target=this.filePath()+'.settings',tmp=target+'.tmp';
    fs.writeFileSync(tmp,this.safeStorage.encryptString(JSON.stringify(value)),{mode:0o600});fs.renameSync(tmp,target);return value;
  }
  async open(id, folder) {
    const row = this.record(id);
    if (row.status !== "completed" || !row.targetPath || !fs.existsSync(row.targetPath)) throw new DesktopBridgeError("DOWNLOAD_FILE_MISSING", "文件不存在或已被移动，请重新下载");
    if (folder) this.showItemInFolder(row.targetPath);
    else { const error = await this.openPath(row.targetPath); if (error) throw new DesktopBridgeError("DOWNLOAD_OPEN_FAILED", "无法打开文件，请检查关联程序"); }
  }
}
function getDownloadManager(state) {
  if (!instances.has(state)) {
    const { app, safeStorage, shell } = require("electron");
    instances.set(state, new DownloadManager({ directory: path.join(app.getPath("userData"), "download-history"), safeStorage,
      openPath: (file) => shell.openPath(file), showItemInFolder: (file) => shell.showItemInFolder(file) }));
  }
  return instances.get(state);
}
// Old clients/tests without the new account binding keep their existing save contract.
function downloadManagerIfBound(state) { return instances.get(state)?.scope ? instances.get(state) : null; }
module.exports = { DownloadManager, getDownloadManager, downloadManagerIfBound, ACTIVE };
