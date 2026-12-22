"use strict";

const {
  DesktopBridgeError,
  EXTERNAL_ALLOWED_DOMAINS,
} = require("./constants.cjs");

// 上传目标由后端预签名结果决定；桌面壳只拒绝非 HTTPS 地址。
function validateHttpsOssUploadUrl(uploadUrl) {
  let url;
  try {
    url = new URL(uploadUrl);
  } catch {
    throw new DesktopBridgeError("INVALID_UPLOAD_URL", "上传地址无效");
  }
  if (url.protocol !== "https:") {
    throw new DesktopBridgeError("UPLOAD_URL_NOT_ALLOWED", "上传地址必须使用 HTTPS");
  }
  return url;
}

// 下载地址复用 HTTPS 校验，错误码换成下载语义。
function validateHttpsOssDownloadUrl(downloadUrl) {
  try {
    return validateHttpsOssUploadUrl(downloadUrl);
  } catch {
    throw new DesktopBridgeError("DOWNLOAD_URL_NOT_ALLOWED", "下载地址无效或未使用 HTTPS");
  }
}

// 外链仅允许 HTTPS 且域名（含子域）在白名单内。
function isAllowedExternalUrl(input) {
  let url;
  try {
    url = new URL(input);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") {
    return false;
  }
  const host = url.hostname;
  return EXTERNAL_ALLOWED_DOMAINS.some(
    (domain) => host === domain || host.endsWith(`.${domain}`),
  );
}

module.exports = {
  validateHttpsOssUploadUrl,
  validateHttpsOssDownloadUrl,
  isAllowedExternalUrl,
};
