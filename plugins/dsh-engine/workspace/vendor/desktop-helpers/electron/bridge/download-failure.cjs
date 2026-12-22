"use strict";

// Strictly project network/fs failures. Never pass raw Error.message/cause, local paths or URLs over IPC.
function downloadFailure(error, stage) {
  const causeCode = error?.cause?.code;
  const rawCode = typeof causeCode === "string" ? causeCode : error?.code;
  const status = Number.isInteger(error?.status) && error.status >= 100 && error.status <= 599 ? error.status : undefined;
  let code = stage === "write" ? "DOWNLOAD_WRITE_FAILED" : stage === "read" ? "DOWNLOAD_READ_FAILED" : "DOWNLOAD_FAILED";
  if (status) code = "DOWNLOAD_HTTP_ERROR";
  else if (rawCode === "ENOSPC") code = "DOWNLOAD_STORAGE_FULL";
  else if (["EACCES", "EPERM"].includes(rawCode)) code = "DOWNLOAD_PERMISSION_DENIED";
  else if (rawCode === "ENOENT") code = "DOWNLOAD_FILE_NOT_FOUND";
  else if (["ENOTFOUND", "EAI_AGAIN"].includes(rawCode)) code = "DOWNLOAD_DNS_ERROR";
  else if (["ECONNRESET", "EPIPE", "UND_ERR_SOCKET"].includes(rawCode)) code = "DOWNLOAD_CONNECTION_RESET";
  else if (["ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"].includes(rawCode) || error?.name === "TimeoutError") code = "DOWNLOAD_TIMEOUT";
  else if (["CERT_HAS_EXPIRED", "DEPTH_ZERO_SELF_SIGNED_CERT", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "ERR_TLS_CERT_ALTNAME_INVALID"].includes(rawCode)) code = "DOWNLOAD_TLS_ERROR";
  else if (error?.name === "AbortError") code = "DOWNLOAD_ABORTED";
  return { code, stage, ...(status ? { httpStatus: status } : {}) };
}

function downloadTarget(url) {
  if (/\.oss-[a-z0-9-]+\.aliyuncs\.com$/i.test(url.hostname)) return "oss";
  return url.pathname.startsWith("/v1/serve/") ? "vault" : "remote";
}
module.exports = { downloadFailure, downloadTarget };
