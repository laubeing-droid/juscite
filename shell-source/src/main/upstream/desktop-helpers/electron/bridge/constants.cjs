"use strict";

// 桌面 bridge 常量与错误类型。语义与原 Tauri 实现（已迁移，源出 lib.rs）逐一对齐，
// 迁移到 Electron 后保持相同的版本号、限额与错误码，前端无需改动。

const BRIDGE_VERSION = "1.4.0";
const DEV_MANIFEST_SIGNATURE_PLACEHOLDER = "UNSIGNED_DEV_PLACEHOLDER";
const MANIFEST_PATH = "desktop-manifest.json";
// 无租约文件句柄有效期 30 分钟；上传批次每 5 分钟续租，30 分钟未续租即失效。
const FILE_HANDLE_TTL_MS = 30 * 60 * 1000;
const FILE_HANDLE_LEASE_RENEW_INTERVAL_MS = 5 * 60 * 1000;
const FILE_HANDLE_LEASE_TTL_MS = 30 * 60 * 1000;
const MAX_PICKED_FILES = 300;
const MAX_BATCH_DOWNLOAD_FILES = 500;
const UPLOAD_RETRY_LIMIT = 3;
const MAX_SAVE_BYTES = 1024 * 1024 * 1024; // 1GB
const MAX_READ_FILE_BYTES = 1024 * 1024 * 1024; // 1GB
const MAX_PRINT_HTML_BYTES = 16 * 1024 * 1024; // 16MB
const MAX_CLIPBOARD_IMAGE_BYTES = 64 * 1024 * 1024; // 64MB
const UPLOAD_TICKET_KID = "react-upload-ticket-prod-2026-01";

// 外链打开仅允许以下域名（含子域）。
const EXTERNAL_ALLOWED_DOMAINS = [
  "desktop-helpersyuejuan.com",
  "www.desktop-helpersyuejuan.com",
  "desktop-helperskeji.com",
  "oss.desktop-helpersyuejuan.com",
  "desktop-helperskeji-file.oss-cn-beijing.aliyuncs.com",
];

// PDF sidecar 相对路径（相对 electron/ 目录）。
const PDF_WORKER_SCRIPT_RELATIVE_PATH = "sidecars/pdf-worker/pdf_worker.py";

// 与前端 DesktopBridgeError 对齐：{ code, message }。经 IPC 传回渲染进程时被包装成带 code 的 Error。
class DesktopBridgeError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "DesktopBridgeError";
    this.code = code;
  }
  toPayload() {
    return { code: this.code, message: this.message };
  }
}

module.exports = {
  BRIDGE_VERSION,
  DEV_MANIFEST_SIGNATURE_PLACEHOLDER,
  MANIFEST_PATH,
  FILE_HANDLE_TTL_MS,
  FILE_HANDLE_LEASE_RENEW_INTERVAL_MS,
  FILE_HANDLE_LEASE_TTL_MS,
  MAX_PICKED_FILES,
  MAX_BATCH_DOWNLOAD_FILES,
  UPLOAD_RETRY_LIMIT,
  MAX_SAVE_BYTES,
  MAX_READ_FILE_BYTES,
  MAX_PRINT_HTML_BYTES,
  MAX_CLIPBOARD_IMAGE_BYTES,
  UPLOAD_TICKET_KID,
  EXTERNAL_ALLOWED_DOMAINS,
  PDF_WORKER_SCRIPT_RELATIVE_PATH,
  DesktopBridgeError,
};
