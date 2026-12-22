"use strict";
const crypto = require("node:crypto");
const { DesktopBridgeError } = require("./constants.cjs");
const { validateHttpsOssDownloadUrl } = require("./net.cjs");
const pending = new Map();
function requestDownloadUrl(sourceId, sender, signal) {
  if (typeof sourceId !== "string" || !/^[a-f0-9-]{36}$/.test(sourceId)) throw new DesktopBridgeError("DOWNLOAD_SOURCE_EXPIRED", "下载来源已失效，请重新发起下载");
  return new Promise((resolve, reject) => {
    const id = crypto.randomUUID();
    const finish = (url, error) => {
      clearTimeout(timer); signal?.removeEventListener("abort", cancel); pending.delete(id);
      if (error) reject(error); else resolve(url);
    };
    const cancel = () => finish(null, new DesktopBridgeError("USER_CANCELLED", "用户取消下载"));
    const timer = setTimeout(() => finish(null, new DesktopBridgeError("DOWNLOAD_SOURCE_EXPIRED", "下载来源已失效，请重新发起下载")), 15000);
    pending.set(id, { senderId: sender.id, finish });
    if (signal?.aborted) { cancel(); return; }
    signal?.addEventListener("abort", cancel, { once: true });
    sender.send("tg:download:resolve-request", { requestId: id, sourceId });
  });
}
function resolveDownloadUrl(senderId, requestId, rawUrl) {
  const request = pending.get(requestId);
  if (!request || request.senderId !== senderId) return;
  try {
    if (!rawUrl) throw new Error("refresh failed");
    request.finish(validateHttpsOssDownloadUrl(rawUrl), null);
  } catch { request.finish(null, new DesktopBridgeError("DOWNLOAD_SOURCE_EXPIRED", "下载授权刷新失败，请重新发起下载")); }
}
module.exports = { requestDownloadUrl, resolveDownloadUrl };
