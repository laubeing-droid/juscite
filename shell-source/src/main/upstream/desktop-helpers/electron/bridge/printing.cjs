"use strict";
/**
 * 系统打印对话框原语（P11-W52 / A1076）。
 *
 * 来源登记（许可义务，见 plugins/dsh-engine/PROVENANCE.md 与本目录 SOURCE.md）：
 * - 来源仓库：juscite-desktop-helpers阅卷-261205-v1.1.13（无许可文件，未授予复制权；照搬须自有授权，
 *   不得标 MIT 或其他宽许可）
 * - 原文件：source/electron/bridge/printing.cjs（458 行原件逐字节留存见 SOURCE.md；
 *   本文件为复制后适配版）
 * - 保留了什么：canonicalizeLocalPath/isSameLocalFile（33-54，逐字）、
 *   isCancelledReason/classifyPrintFailure（57-93，逐字）、printerDiagnosticDetail
 *   （95-102，逐字：只落整数与布尔，不含打印机名）、inspectPrinters（104-123，逐字：
 *   探测失败不伪装零打印机）、validatePrintDialogRequest（158-177，逐字）、
 *   openPrintDialog（294-447 主体：独立 partition 打印宿主窗、闭集 file:// 拦截、
 *   先探打印机 count===0 才 NO_PRINTER_AVAILABLE、show+focus 后 print() 带显式
 *   A4 pageSize、10 分钟超时兜底、closed 等同取消、finally 回收窗与临时目录）。
 * - 适配改了什么（施工单 A1076「只原生手动打印函数/局部依赖」）：
 *   1) 删 ./download-manager.cjs、./download-stream.cjs、./state.cjs 三个依赖
 *      （原 printHtmlToPdf 下载会话 wrapper 与 renderHtmlToPdf 原版不搬——本宿主
 *      HTML→PDF 主路径由 P02-W16 强化版 upstream/desktop-helpers/printing.cjs 承接，
 *      不留两份重复实现；normalizePdfFileName/validatePrintRequest/validateImageAssets
 *      随 wrapper 删）。
 *   2) openPrintDialog 签名 (state, options, ctx) → (options, ctx={window,
 *      deviceName?, copies?, allowedFiles?})：会话 sender 与文件范围由挂接处
 *      （src/main/ipc.ts print:system handler）负责——sender 经 registerIpc 统一
 *      verifyIpcSender，路径经 canonicalizeLocalPath 限本机受控目录后才传入；
 *      allowedFiles 为调用方受控校验后追加放行的 file 清单（打 PDF 原件时 embed
 *      引用该文件，闭集拦截只放行自身 HTML + 这批受控文件，不扩大可访问范围）；
 *      能力闸 ensureCapability/recordBridgeError 删除（诊断只落整数/布尔，调用方
 *      返回 {ok:false,error:'printer_probe_failed',diagnostic:{code:number}}，
 *      不伪装零打印机）。
 *   3) inspectPrinters 在 openPrintDialog 内的探测失败（count===null）原样放行给
 *      系统面板（原件语义）；探测异常分类由调用方经 outcome.reason 具名返回。
 * - constants.cjs 为原件逐字节复制（DesktopBridgeError/MAX_PRINT_HTML_BYTES）。
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { fileURLToPath } = require("node:url");
const { BrowserWindow, dialog } = require("electron");
const {
  DesktopBridgeError,
  MAX_PRINT_HTML_BYTES,
} = require("./constants.cjs");

// print() 的回调由系统打印对话框驱动。个别平台/驱动下回调可能不回来，超时兜底
// 保证 Promise 一定落地、临时目录与打印窗口一定回收，前端不会永久 pending。
const PRINT_DIALOG_TIMEOUT_MS = 10 * 60 * 1000;

// 调起系统面板时交给 Chromium 的初始纸张。必须显式给值——原因见 openPrintDialog
// 里 print() 调用处的注释。
const PRINT_DIALOG_PAGE_SIZE = "A4";

// 打印/导出窗口只允许加载它自己那一个临时 HTML，其余 file:// 一律拒绝。
// 判定必须按**真实文件路径**比较，不能按 URL 字符串比较：`pathToFileURL()` 会把 `~`
// 百分号编码成 `%7E`，而 Chromium 请求 file:// 时按原字符发出。Windows 上只要临时目录
// 落在 8.3 短名下（用户名超过 8 字符即生成，如 Administrator → ADMINI~1，且 Node 的
// os.tmpdir() 读的 TEMP 正是短名形式），逐字比较必然不等，于是窗口自己的文档被 cancel，
// loadFile 直接 ERR_BLOCKED_BY_CLIENT——打印面板根本来不及弹。
// 归一到规范路径同时消掉短名与大小写差异；它只放行"同一个文件"，不扩大可访问范围。
function canonicalizeLocalPath(candidate) {
  const resolved = path.resolve(candidate);
  let canonical = resolved;
  try {
    canonical = fs.realpathSync.native(resolved);
  } catch {
    // 文件可能已被清理；退回 resolve 结果，保持判定确定性。
    canonical = resolved;
  }
  return process.platform === "win32" ? canonical.toLowerCase() : canonical;
}

function isSameLocalFile(requestUrl, expectedPath) {
  let candidatePath;
  try {
    candidatePath = fileURLToPath(requestUrl);
  } catch {
    // 非 file:// 或畸形 URL：拒绝。
    return false;
  }
  return canonicalizeLocalPath(candidatePath) === canonicalizeLocalPath(expectedPath);
}

// Chromium 用 failureReason 区分"用户取消"和真实失败；取消属正常结果，不报错。
function isCancelledReason(reason) {
  return /cancel/i.test(reason);
}

// Chromium 的 failureReason 是固定取值（canceled / Invalid printer settings /
// Printing failed）。映射成本壳自己的稳定错误码，既让用户看到可操作的提示，也让
// 诊断只落稳定码、不落原始串（符合诊断字段白名单）。
function classifyPrintFailure(reason, hasDefaultPrinter) {
  if (/invalid printer settings/i.test(reason)) {
    return hasDefaultPrinter
      ? {
        code: "PRINT_SETTINGS_INVALID",
        message: "打印机设置无效，请检查默认打印机是否可用后重试",
      }
      : {
        code: "PRINT_NO_DEFAULT_PRINTER",
        message: "系统未设置默认打印机，请在系统设置中设为默认后重试",
      };
  }
  if (/printing failed/i.test(reason)) {
    return {
      code: "PRINT_JOB_FAILED",
      message: "打印失败，请检查打印机状态（是否离线、缺纸或暂停）后重试",
    };
  }
  // 同步 throw 没有 failureReason；缺默认打印机是这一路最常见的成因。
  if (!hasDefaultPrinter) {
    return {
      code: "PRINT_NO_DEFAULT_PRINTER",
      message: "系统未设置默认打印机，请在系统设置中设为默认后重试",
    };
  }
  return {
    code: "PRINT_DIALOG_FAILED",
    message: "调起系统打印失败，请检查打印机后重试",
  };
}

// 只落整数与布尔，不含打印机名称（可能带主机名/用户名），符合诊断字段白名单。
function printerDiagnosticDetail(printerInfo) {
  return [
    `printers=${printerInfo.count}`,
    `hasDefault=${printerInfo.hasDefault}`,
    `defaultStatus=${printerInfo.defaultStatus}`,
  ].join(";");
}

// 只取用于判断和诊断的事实，不取打印机名称（可能含主机名/用户名）。
// status 语义按平台不同（Windows 0=就绪，CUPS 3=空闲），因此只作诊断、不作门禁，
// 避免在某一端误拦本可打印的设备。
async function inspectPrinters(printWindow) {
  try {
    const printers = await printWindow.webContents.getPrintersAsync();
    if (!Array.isArray(printers)) {
      return { count: null, hasDefault: true, defaultStatus: null };
    }
    const fallback = printers.find((printer) => printer && printer.isDefault === true);
    return {
      count: printers.length,
      hasDefault: Boolean(fallback),
      defaultStatus: fallback && typeof fallback.status === "number" ? fallback.status : null,
    };
  } catch {
    // 探测本身失败不阻断，交给系统面板决定；hasDefault 取乐观值避免误报文案。
    return { count: null, hasDefault: true, defaultStatus: null };
  }
}

function validatePrintDialogRequest(options) {
  if (!options || typeof options !== "object" || typeof options.html !== "string") {
    throw new DesktopBridgeError("INVALID_PRINT_REQUEST", "打印内容无效");
  }
  const htmlBytes = Buffer.byteLength(options.html, "utf8");
  if (htmlBytes === 0) {
    throw new DesktopBridgeError("INVALID_PRINT_REQUEST", "打印内容不能为空");
  }
  if (htmlBytes > MAX_PRINT_HTML_BYTES) {
    throw new DesktopBridgeError("PRINT_CONTENT_TOO_LARGE", "打印内容超过桌面端限制");
  }
  const documentTitle = typeof options.documentTitle === "string"
    ? options.documentTitle.trim().slice(0, 180)
    : "";
  return {
    documentTitle: documentTitle || "打印文档",
    html: options.html,
    landscape: options.landscape === true,
  };
}

// 系统打印对话框是模态于调用窗口的原生窗口：宿主窗口不可见时，Windows 上对话框
// 不会呈现给用户，print() 回调也永不触发，前端会永久停在 pending。因此这里必须把
// 打印宿主窗口显示出来（等同于一个临时打印预览窗），再调用 webContents.print()。
// 调用方（src/main/ipc.ts print:system）已先做 sender 校验与路径受控校验。
async function openPrintDialog(options, ctx) {
  const request = validatePrintDialogRequest(options);
  // 调用方受控校验后的追加放行集（打 PDF 原件时=该 PDF；闭集语义不变）。
  const allowedExtra = Array.isArray(ctx && ctx.allowedFiles) ? ctx.allowedFiles : [];
  let printWindow = null;
  let tempDir = null;
  try {
    printWindow = new BrowserWindow({
      show: false,
      parent: ctx && ctx.window ? ctx.window : undefined,
      width: 960,
      height: 720,
      center: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      autoHideMenuBar: true,
      backgroundColor: "#ffffff",
      paintWhenInitiallyHidden: true,
      webPreferences: {
        contextIsolation: true,
        javascript: false,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false,
        partition: `desktop-helpers-print-dialog-${crypto.randomUUID()}`,
      },
    });
    let htmlPath;
    try {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "desktop-helpers-print-dialog-"));
      htmlPath = path.join(tempDir, "document.html");
      fs.writeFileSync(htmlPath, request.html, "utf8");
    } catch {
      // Node 的 fs 错误带本地路径，不能透给渲染进程，转成固定错误码。
      throw new DesktopBridgeError("PRINT_DIALOG_FAILED", "准备打印内容失败，请稍后重试");
    }

    printWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    printWindow.webContents.session.webRequest.onBeforeRequest(
      { urls: ["file://*/*"] },
      (details, callback) => callback({
        cancel: ![htmlPath, ...allowedExtra].some((candidate) => isSameLocalFile(details.url, candidate)),
      }),
    );
    printWindow.webContents.on("will-navigate", (event, url) => {
      if (!isSameLocalFile(url, htmlPath)) {
        event.preventDefault();
      }
    });

    await printWindow.loadFile(htmlPath);
    printWindow.setTitle(request.documentTitle);
    // 系统未安装任何打印机时 print() 会立即失败回调，若此时窗口已显示，用户只会看到
    // 一个一闪而过的窗口。因此先探测打印机，完全没有设备才直接报错。
    // 「有设备但没有默认」不拦：系统面板仍可让用户手选打印机，提前拦会误伤本可打印
    // 的用户；该事实只用于 print() 真失败后挑选更准确的提示。
    // 探测失败（count===null）不伪装零打印机：原样放行给系统面板（A1076）。
    const printerInfo = await inspectPrinters(printWindow);
    if (printerInfo.count === 0) {
      throw new DesktopBridgeError(
        "NO_PRINTER_AVAILABLE",
        "系统未检测到可用打印机，请先在系统设置中添加打印机",
      );
    }
    printWindow.show();
    printWindow.focus();

    const outcome = await new Promise((resolve, reject) => {
      let settled = false;
      const settle = (value) => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        // 必须摘掉监听器：finally 的 destroy() 会再次触发 closed，而那时窗口正
        // 持有原生模态打印面板，回调里再动窗口会抛出逃逸到 IPC 层的原生异常。
        printWindow.removeListener("closed", onClosed);
        resolve(value);
      };
      const onClosed = () => settle({ printed: false, reason: "" });
      const timer = setTimeout(
        () => settle({ printed: false, reason: "" }),
        PRINT_DIALOG_TIMEOUT_MS,
      );
      // 用户可能把打印宿主窗口直接关掉，等同于取消。
      printWindow.once("closed", onClosed);
      try {
        printWindow.webContents.print(
          {
            landscape: request.landscape,
            printBackground: true,
            silent: false,
            ...(ctx && typeof ctx.deviceName === "string" && ctx.deviceName.trim() !== ""
              ? { deviceName: ctx.deviceName.trim() }
              : {}),
            ...(ctx && Number.isInteger(ctx.copies) && ctx.copies > 0
              ? { copies: Math.min(ctx.copies, 999) }
              : {}),
            // 必须显式给纸张尺寸：不传时 Chromium 要从默认打印机驱动推导纸张，部分
            // Windows 驱动（含虚拟打印机）此时返回空尺寸，PrintSettings 的 page size /
            // printable area / content size 全为空，校验直接失败，结果是系统面板永不
            // 呈现、print() 回调也永不触发，前端只能等 10 分钟超时。给定 A4 后校验通过、
            // 面板正常弹出。A4 只是面板的初始值，用户仍可在系统面板里改纸张。
            pageSize: PRINT_DIALOG_PAGE_SIZE,
          },
          (success, failureReason) =>
            settle({ printed: success === true, reason: failureReason || "" }),
        );
      } catch {
        // Windows 上无有效打印设备或驱动异常时 print() 是同步抛出，不走回调。
        clearTimeout(timer);
        printWindow.removeListener("closed", onClosed);
        settled = true;
        const failure = classifyPrintFailure("", printerInfo.hasDefault);
        reject(new DesktopBridgeError(failure.code, failure.message));
      }
    });

    // 取消是正常结果；其余失败必须报错，否则前端会把打印失败显示成"已完成"。
    if (!outcome.printed && outcome.reason && !isCancelledReason(outcome.reason)) {
      const failure = classifyPrintFailure(outcome.reason, printerInfo.hasDefault);
      throw new DesktopBridgeError(failure.code, failure.message);
    }
    return { printed: outcome.printed, printers: printerInfo.count };
  } catch (error) {
    // 兜底：非 DesktopBridgeError 统一收敛为明确错误码，不把原始串透给渲染进程。
    if (error instanceof DesktopBridgeError) {
      throw error;
    }
    throw new DesktopBridgeError("PRINT_DIALOG_FAILED", "调起系统打印失败，请检查打印机后重试");
  } finally {
    if (printWindow && !printWindow.isDestroyed()) {
      // destroy() 会强杀正持有原生模态面板的窗口；close() 走正常关闭流程更安全，
      // 且此时 closed 监听器已摘除，不会再回到已 settled 的 Promise。
      try {
        printWindow.close();
      } catch {
        // 关闭失败再退回强制销毁，确保窗口不泄漏。
      }
      if (!printWindow.isDestroyed()) {
        printWindow.destroy();
      }
    }
    if (tempDir) {
      await fs.promises.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

module.exports = {
  PRINT_DIALOG_TIMEOUT_MS,
  classifyPrintFailure,
  canonicalizeLocalPath,
  inspectPrinters,
  isCancelledReason,
  isSameLocalFile,
  openPrintDialog,
  printerDiagnosticDetail,
  validatePrintDialogRequest,
};
