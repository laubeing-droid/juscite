"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { DesktopBridgeError } = require("./constants.cjs");
function fileIdentity(target) {
  try {
    const stat = fs.statSync(target);
    return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
  } catch (error) { if (error.code === "ENOENT") return null; throw error; }
}
/** Synchronous publication fence. Works on NTFS/APFS/SMB/FAT without requiring hard links. */
function publishFile(temporary, target, job, exclusive = false) {
  job?.check();
  if (exclusive || job?.expectedTarget === null) {
    const extension = path.extname(target);
    const stem = target.slice(0, target.length - extension.length);
    for (let suffix = 1; suffix <= 10000; suffix++) {
      const candidate = suffix === 1 ? target : `${stem} (${suffix})${extension}`;
      let fd;
      try { fd = fs.openSync(candidate, "wx", 0o600); }
      catch (error) { if (error.code === "EEXIST") continue; throw error; }
      fs.closeSync(fd);
      const reservation = fileIdentity(candidate);
      try { job?.beforePublish?.(temporary,candidate); if(fileIdentity(candidate)!==reservation)throw new DesktopBridgeError("DOWNLOAD_TARGET_CHANGED","目标文件在发布期间发生变化"); fs.renameSync(temporary, candidate); }
      catch (error) {
        // Only remove the exact empty placeholder owned by this publication attempt.
        if (fileIdentity(candidate) === reservation) fs.rmSync(candidate, { force: true });
        throw error;
      }
      job?.markPublished(); job?.target(candidate); return candidate;
    }
    throw new DesktopBridgeError("DOWNLOAD_TARGET_CONFLICT", "同名文件过多，请选择其他名称");
  }
  if (job?.expectedTarget !== undefined && fileIdentity(target) !== job.expectedTarget) {
    throw new DesktopBridgeError("DOWNLOAD_TARGET_CHANGED", "目标文件在保存期间发生变化，请重新选择名称保存");
  }
  fs.renameSync(temporary, target); job?.markPublished(); return target;
}
module.exports = { fileIdentity, publishFile };
