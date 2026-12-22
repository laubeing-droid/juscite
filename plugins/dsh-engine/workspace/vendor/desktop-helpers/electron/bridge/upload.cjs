"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { Readable } = require("node:stream");
const {
  DesktopBridgeError,
  UPLOAD_RETRY_LIMIT,
} = require("./constants.cjs");
const {
  ensureCapability,
  recordNetworkDiagnostic,
  sanitizeUrlForLog,
} = require("./state.cjs");
const { validateHttpsOssUploadUrl } = require("./net.cjs");

// 解析上传体来源：内存字节 / 文件句柄 / 直接路径。文件名须与 options.fileName 一致。
function resolveUploadBody(options, state) {
  if (options.bytes != null) {
    const buffer = Buffer.from(options.bytes);
    return { size: buffer.length, kind: "bytes", buffer };
  }

  let filePath;
  if (options.fileHandleId) {
    filePath = state.fileHandles.get(options.fileHandleId);
  } else if (options.path) {
    filePath = options.path;
  } else {
    throw new DesktopBridgeError("FILE_HANDLE_NOT_FOUND", "缺少可上传的文件句柄");
  }

  if (path.basename(filePath) !== options.fileName) {
    throw new DesktopBridgeError("FILE_BINDING_MISMATCH", "上传文件名与所选文件不一致");
  }
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    throw new DesktopBridgeError("INVALID_FILE", "读取上传文件失败");
  }
  if (!stat.isFile()) {
    throw new DesktopBridgeError("INVALID_FILE", "上传路径不是文件");
  }
  return { size: stat.size, kind: "file", path: filePath };
}

function buildHeaders(options, size) {
  const headers = {
    "Content-Type": options.contentType || "application/octet-stream",
    "Content-Length": String(size),
    "X-File-Name": encodeURIComponent(options.fileName),
  };
  if (options.headers) {
    for (const [key, value] of Object.entries(options.headers)) {
      headers[key] = value;
    }
  }
  return headers;
}

function bodyForFetch(body) {
  if (body.kind === "bytes") {
    return { body: body.buffer };
  }
  // 大文件流式上传，避免整文件读进内存。
  const stream = Readable.toWeb(fs.createReadStream(body.path));
  return { body: stream, duplex: "half" };
}

function shouldRetry(status, isNetworkError) {
  if (typeof status === "number") {
    return status >= 500 && status <= 599;
  }
  return isNetworkError;
}

// OSS 直传：HTTPS + 白名单校验，可选上传 ticket 验签，5xx / 网络错误重试至多 3 次。
async function putFileToUrl(state, options) {
  ensureCapability(state, "uploadToOss", "OSS 上传能力已被禁用");
  const uploadUrl = validateHttpsOssUploadUrl(options.uploadUrl);
  const body = resolveUploadBody(options, state);

  const headers = buildHeaders(options, body.size);
  let lastError = "OSS 上传失败";

  for (let attempt = 1; attempt <= UPLOAD_RETRY_LIMIT; attempt += 1) {
    try {
      // P13-W05 (A1074): per-request outbound authorization BEFORE any HTTP request is issued.
      if (typeof options.authorize === "function") {
        await options.authorize(uploadUrl);
      }
      const fetchFn = typeof options.fetch === "function" ? options.fetch : fetch;
      const response = await fetchFn(uploadUrl, {
        method: "PUT",
        headers,
        redirect: "error",
        ...(options.signal ? { signal: options.signal } : {}),
        ...bodyForFetch(body),
      });
      if (response.ok) {
        return { fileUrl: options.fileUrl };
      }
      if (response.status >= 300 && response.status < 400) {
        lastError = `OSS 上传拒绝重定向：HTTP ${response.status}`;
        recordNetworkDiagnostic(state, "UPLOAD_REDIRECT_BLOCKED", "OSS 上传拒绝重定向", options.uploadUrl, response.status);
        break;
      }
      lastError = `OSS 上传失败：HTTP ${response.status}`;
      console.warn(
        `[upload] 返回异常 url=${sanitizeUrlForLog(options.uploadUrl)} status=${response.status} attempt=${attempt}`,
      );
      recordNetworkDiagnostic(state, "UPLOAD_HTTP_ERROR", "OSS 上传返回异常状态", options.uploadUrl, response.status);
      if (!shouldRetry(response.status, false)) {
        break;
      }
    } catch (error) {
      if (error && (error.code === "UPLOAD_UNAUTHORIZED" || error.code === "OUTBOUND_DENIED" || error.code === "REDIRECT_BLOCKED")) {
        throw error;
      }
      if (options.signal && options.signal.aborted) {
        throw new DesktopBridgeError("UPLOAD_CANCELLED", "OSS 上传已取消");
      }
      lastError = (error && error.message && /redirect/i.test(error.message)) ? "OSS 上传拒绝重定向" : "OSS 上传网络错误";
      console.warn(
        `[upload] 网络异常 url=${sanitizeUrlForLog(options.uploadUrl)} attempt=${attempt}`,
      );
      recordNetworkDiagnostic(state, "UPLOAD_NETWORK_ERROR", "OSS 上传网络异常", options.uploadUrl, null);
      if (/redirect/i.test(String(error && error.message))) {
        break;
      }
      if (!shouldRetry(null, true)) {
        break;
      }
    }
  }

  throw new DesktopBridgeError("UPLOAD_FAILED", lastError);
}

module.exports = { putFileToUrl };
