"use strict";
/**
 * HTML→PDF 渲染原语（P02-W16 / A1075）。
 *
 * 来源登记（许可义务，见 plugins/dsh-engine/PROVENANCE.md）：
 * - 来源仓库：juscite-desktop-helpers阅卷-261205-v1.1.13（无许可文件，未授予复制权；照搬须自有授权，
 *   不得标 MIT 或其他宽许可）
 * - 原文件：source/electron/bridge/printing.cjs（原账登记 33-53 canonicalizeLocalPath/
 *   isSameLocalFile、194-267 renderHtmlToPdf 完整核）
 * - 改了什么（施工单具名修正，共两处）：
 *   1) onBeforeRequest 原第 228-230 行只对 file:// 白名单（urls 过滤只含 file:// 通配），
 *      http(s) 不在过滤面＝不拦。扩成闭集资源拦截：无 urls 过滤全拦截——http/https/ws/wss/ftp
 *      一律 cancel；file:// 只放行 canonicalizeLocalPath/isSameLocalFile 校验通过的自身 HTML
 *      与白名单 PNG/JPEG（allowedFiles 闭集）；data:/blob: 为已内联内容不是网络取回，放行。
 *      will-navigate 同口径闭集（原已按 isSameLocalFile 判，保持）。
 *   2) 删原 download/诊断 singleton 依赖（downloadManagerIfBound/writeGeneratedFile/
 *      ensureCapability/recordBridgeError/dialog/state.cjs/constants.cjs 全不引）；
 *      输出路径与中止信号改由参数传入（renderHtmlToPdf(html, outPath, assets, signal)），
 *      PDF 字节写出本函数内完成（mkdir + writeFileSync mode 0o600），返回 {path, bytes}。
 * - 保原样：独立 partition（desktop-helpers-print-<uuid>）、javascript:false、sandbox:true、
 *   contextIsolation:true、nodeIntegration:false、临时目录 mkdtemp+0o600、
 *   printToPDF A4+preferCSSPageSize+taggedPDF、完成/失败都销毁窗口不残留。
 * - 上层 wrapper（原 printHtmlToPdf 的保存对话框/下载会话/诊断分类）不搬：本宿主的
 *   调用方（src/main/index.ts printHtmlToPdf）保持自身签名与返回形状。
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { fileURLToPath, pathToFileURL } = require("node:url");
const { BrowserWindow } = require("electron");

// 打印/导出窗口只允许加载它自己那一个临时 HTML 与白名单图片资产，其余 file:// 一律拒绝。
// 判定必须按**真实文件路径**比较，不能按 URL 字符串比较：`pathToFileURL()` 会把 `~`
// 百分号编码成 `%7E`，而 Chromium 请求 file:// 时按原字符发出。Windows 上只要临时目录
// 落在 8.3 短名下（用户名超过 8 字符即生成，如 Administrator → ADMINI~1，且 Node 的
// os.tmpdir() 读的 TEMP 正是短名形式），逐字比较必然不等，于是窗口自己的文档被 cancel，
// loadFile 直接 ERR_BLOCKED_BY_CLIENT——PDF 也导不出。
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

// 闭集资源拦截判定（A1075 具名修正 1）：默认拒绝；只有 file:// 命中 allowedFiles
// 闭集，或 data:/blob: 内联内容才放行。http/https/ws/wss/ftp 与其他一切 scheme
// （含 chrome://、chrome-extension:// 等）一律 cancel——外链无请求、脚本不执行。
function isAllowedByClosedSet(requestUrl, allowedFiles) {
  let scheme = "";
  try {
    scheme = new URL(requestUrl).protocol;
  } catch {
    return false; // 畸形 URL：拒绝。
  }
  if (scheme === "data:" || scheme === "blob:") return true; // 已内联，无网络取回
  if (scheme !== "file:") return false; // http(s)/ws(s)/ftp 与未知 scheme 一律拒
  return [...allowedFiles].some((candidate) => isSameLocalFile(requestUrl, candidate));
}

/**
 * 渲染 HTML 到 A4 PDF 并写到 outPath。隐藏沙箱窗（禁 JS + 独立 partition），
 * 闭集资源拦截；完成/失败/取消都销毁窗口并清理临时目录。
 * @param {string} html - 要渲染的完整 HTML 文档。
 * @param {string} outPath - PDF 输出路径（父目录自动创建；已存在则覆盖）。
 * @param {Array<{id: string, mimeType: "image/png"|"image/jpeg", data: Buffer}>} [assets]
 *   白名单图片资产；HTML 内以 `tg-print-asset:<id>"` 占位引用，渲染前替换为本地
 *   file:// URL（只放行这些文件，别的一律进不来）。
 * @param {AbortSignal} [signal] - 取消信号；中止即销毁窗口（原语自身不留窗）。
 * @returns {Promise<{path: string, bytes: number}>}
 */
async function renderHtmlToPdf(html, outPath, assets = [], signal) {
  let cancelPrint;
  let printWindow = null;
  let tempDir = null;
  let completed = false;
  if (typeof html !== "string" || html.length === 0) {
    throw new Error("PDF 打印内容不能为空");
  }
  if (typeof outPath !== "string" || outPath.trim() === "") {
    throw new Error("PDF 输出路径无效");
  }
  try {
    printWindow = new BrowserWindow({
      show: false,
      backgroundColor: "#ffffff",
      paintWhenInitiallyHidden: true,
      webPreferences: {
        contextIsolation: true,
        javascript: false,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false,
        partition: `desktop-helpers-print-${crypto.randomUUID()}`,
      },
    });
    cancelPrint = () => { if (printWindow && !printWindow.isDestroyed()) printWindow.destroy(); };
    signal?.addEventListener("abort", cancelPrint, { once: true });
    signal?.throwIfAborted();
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "desktop-helpers-pdf-"));
    const htmlPath = path.join(tempDir, "document.html");
    const allowedFiles = new Set([htmlPath]);
    for (const asset of assets) {
      const assetPath = path.join(tempDir, `${asset.id}.${asset.mimeType === "image/png" ? "png" : "jpg"}`);
      fs.writeFileSync(assetPath, asset.data, { mode: 0o600 });
      allowedFiles.add(assetPath);
      html = html.replaceAll(`tg-print-asset:${asset.id}"`, `${pathToFileURL(assetPath).href}"`);
    }
    fs.writeFileSync(htmlPath, html, { encoding: "utf8", mode: 0o600 });

    printWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    // 闭集拦截（具名修正 1）：不设 urls 过滤面——所有请求进同一判定；默认拒绝。
    printWindow.webContents.session.webRequest.onBeforeRequest(
      (details, callback) => callback({ cancel: !isAllowedByClosedSet(details.url, allowedFiles) }),
    );
    printWindow.webContents.on("will-navigate", (event, url) => {
      if (!isSameLocalFile(url, htmlPath)) {
        event.preventDefault();
      }
    });

    await printWindow.loadFile(htmlPath);
    const pdf = await printWindow.webContents.printToPDF({
      displayHeaderFooter: false,
      generateDocumentOutline: true,
      generateTaggedPDF: true,
      pageSize: "A4",
      preferCSSPageSize: true,
      printBackground: true,
    });
    completed = true;
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, pdf, { mode: 0o600 });
    return { path: outPath, bytes: pdf.length };
  } finally {
    if (cancelPrint) signal?.removeEventListener("abort", cancelPrint);
    if (tempDir) {
      await fs.promises.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
    }
    if (printWindow && !printWindow.isDestroyed()) {
      const destroyWindow = () => {
        if (printWindow && !printWindow.isDestroyed()) {
          printWindow.destroy();
        }
      };
      if (completed) {
        setImmediate(destroyWindow);
      } else {
        destroyWindow();
      }
    }
  }
}

module.exports = {
  canonicalizeLocalPath,
  isAllowedByClosedSet,
  isSameLocalFile,
  renderHtmlToPdf,
};
