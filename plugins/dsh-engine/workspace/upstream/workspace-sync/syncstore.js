'use strict';
/**
 * 工作空间同步记录：每个账号的每个工作文件夹一个文件 `<dir>/<key>.json`（key = `<uid>/<wsKey>`），
 * `{ cursor, pending: { rel: etag }, files: { rel: { mtimeMs, size, hash, etag } }, conflicts: { rel: { choice, backupPath, remotePath, etag, localHash, remoteHash, rollbackPath, at, resolvedAt } } }`。
 *
 * P12-W83 改动（源：juscite-workspace-syncAI-261206-v1.2.3，UNLICENSED，不得标为 MIT）：
 *   追加同库 conflicts 决策表与 conflicts/getConflict/setConflict 方法；保持
 *   cursor/pending/files/原子 rename 及损坏/写失败显式状态不吞为空记录。
 *
 * - cursor：服务端 /api/workspace/changes 给的游标，原样存、原样传回（客户端不用自己的时钟）。
 * - pending：下行没处理成功（下载失败 / 文件被占用 / 被取文件跳过）的文件，下一次下行接着处理。
 * - files：hash 是本地内容，etag 是云端对象。本地哈希变了 = 用户改过，云端 ETag 变了 = AI 改过。
 *
 * 读进内存后不再碰磁盘；写合并 WRITE_DELAY_MS 内的修改，先写临时文件再改名，进程随时被杀也不会写坏。
 */
const fs = require('fs');
const path = require('path');

const WRITE_DELAY_MS = 500;

class SyncStore {
  constructor(dir) {
    this._dir = dir;
    this._data = new Map();     // key → { cursor, pending, files }
    this._dirty = new Set();
    this._timer = null;
    this.lastError = '';
  }

  _load(key) {
    let d = this._data.get(key);
    if (d) return d;
    d = { cursor: null, pending: {}, files: {}, conflicts: {} };
    let raw;
    try {
      raw = fs.readFileSync(this._file(key), 'utf8');
    } catch (e) {
      if (e && e.code === 'ENOENT') { this._data.set(key, d); return d; }
      this.lastError = 'sync_store_unreadable';
      throw Object.assign(new Error('同步记录不可读：' + (e && e.code || 'unknown')), { code: 'sync_store_unreadable' });
    }
    let j;
    try { j = JSON.parse(raw); } catch (_) { j = undefined; }
    if (!j || typeof j !== 'object' || Array.isArray(j) || !j.pending || typeof j.pending !== 'object' || !j.files || typeof j.files !== 'object') {
      // 腐坏记录不得当成"全新空记录"静默放行（那会把原记录当没同步过，重推全盘或漏拉）。
      this.lastError = 'sync_store_corrupt';
      throw Object.assign(new Error('同步记录已损坏，拒绝按空记录继续；请保留现场文件排查或显式重置'), { code: 'sync_store_corrupt' });
    }
    const conflicts = j.conflicts && typeof j.conflicts === 'object' && !Array.isArray(j.conflicts) ? { ...j.conflicts } : {};
    d = { cursor: j.cursor ?? null, pending: { ...j.pending }, files: { ...j.files }, conflicts };
    this._data.set(key, d);
    return d;
  }

  _file(key) { return path.join(this._dir, key + '.json'); }

  _touch(key) {
    this._dirty.add(key);
    if (!this._timer) {
      this._timer = setTimeout(() => this.flush(), WRITE_DELAY_MS);
      if (this._timer.unref) this._timer.unref();
    }
  }

  files(key) { return this._load(key).files; }

  get(key, rel) { return this._load(key).files[rel]; }

  /** rec 为 null 删掉这条 */
  set(key, rel, rec) {
    const d = this._load(key);
    if (JSON.stringify(d.files[rel]) === JSON.stringify(rec || undefined)) return;
    if (rec) d.files[rel] = rec; else delete d.files[rel];
    this._touch(key);
  }

  cursor(key) { return this._load(key).cursor; }

  setCursor(key, cursor) {
    this._load(key).cursor = cursor;
    this._touch(key);
  }

  pending(key) { return this._load(key).pending; }

  conflicts(key) { return this._load(key).conflicts; }

  getConflict(key, rel) { return this._load(key).conflicts[rel] || null; }

  /** rec 为 null 删掉冲突记录 */
  setConflict(key, rel, rec) {
    const d = this._load(key);
    const prev = d.conflicts[rel];
    const next = rec || undefined;
    if (JSON.stringify(prev) === JSON.stringify(next)) return;
    if (rec) d.conflicts[rel] = { ...rec }; else delete d.conflicts[rel];
    this._touch(key);
  }

  /** 切根到新案卷根时丢弃该 scopeKey 的旧回执（cursor/pending/files 全清，文件删除；不把旧记录套给新根）。 */
  reset(key) {
    let file = null;
    try { file = this._file(key); fs.unlinkSync(file); } catch (_) { /* 没有或已删 */ }
    this._data.delete(key);
    this._dirty.delete(key);
    if (!this._dirty.size && this._timer) { clearTimeout(this._timer); this._timer = null; }
  }

  /** etag 为 null 删掉这条 */
  setPending(key, rel, etag) {
    const d = this._load(key);
    if (etag == null ? !(rel in d.pending) : d.pending[rel] === etag) return;
    if (etag == null) delete d.pending[rel]; else d.pending[rel] = etag;
    this._touch(key);
  }

  /** 立刻写盘（退出前调用）。返回是否全部写成功；写失败的留着 dirty 并记 lastError（不得标已同步）。 */
  flush() {
    clearTimeout(this._timer);
    this._timer = null;
    let ok = true;
    for (const key of [...this._dirty]) {
      const file = this._file(key);
      const tmp = `${file}.${process.pid}.tmp`;
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(tmp, JSON.stringify(this._data.get(key)));
        fs.renameSync(tmp, file);
        this._dirty.delete(key);
      } catch (e) {
        ok = false;
        this.lastError = 'sync_store_write_failed';
        try { fs.unlinkSync(tmp); } catch (__) { /* ignore */ }
      }
    }
    if (ok && this.lastError === 'sync_store_write_failed') this.lastError = '';
    return ok;
  }
}

module.exports = { SyncStore };
