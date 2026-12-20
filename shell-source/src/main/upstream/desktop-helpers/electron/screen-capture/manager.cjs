"use strict";

const crypto = require("node:crypto");
const path = require("node:path");
const { DesktopBridgeError } = require("../bridge/constants.cjs");
const {
  contentBoundsToPixelRect,
  displaySignature,
  initialPreviewBounds,
  selectionToPixelRect,
} = require("./geometry.cjs");

const MAX_PREVIEWS = 8;
const MAX_IMAGE_PIXELS = 36_000_000;
const MAX_DECODED_BYTES = 512 * 1024 * 1024;
const PREVIEW_TITLEBAR_HEIGHT = 32;

function captureError(code, message) {
  return new DesktopBridgeError(code, message);
}

function requestThumbnailSize(display) {
  let width = Math.max(1, Math.round(display.bounds.width * display.scaleFactor));
  let height = Math.max(1, Math.round(display.bounds.height * display.scaleFactor));
  const pixels = width * height;
  if (pixels > MAX_IMAGE_PIXELS) {
    const factor = Math.sqrt(MAX_IMAGE_PIXELS / pixels);
    width = Math.floor(width * factor);
    height = Math.floor(height * factor);
  }
  return { width, height };
}

function lockDownLocalWindow(window) {
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  window.webContents.session.webRequest.onBeforeRequest((details, callback) => {
    const allowed = details.url.startsWith("file:") || details.url.startsWith("blob:");
    callback({ cancel: !allowed });
  });
}

class ScreenCaptureManager {
  constructor({ BrowserWindow, desktopCapturer, ipcMain, screen, shell, systemPreferences, platform = process.platform, baseDir = __dirname }) {
    this.BrowserWindow = BrowserWindow;
    this.desktopCapturer = desktopCapturer;
    this.ipcMain = ipcMain;
    this.screen = screen;
    this.shell = shell;
    this.systemPreferences = systemPreferences;
    this.platform = platform;
    this.baseDir = baseDir;
    this.active = null;
    this.inProgress = false;
    this.previews = new Map();
    this.decodedBytes = 0;
    this.disposed = false;
    this.registerInternalIpc();
  }

  isAvailable() {
    return !this.disposed && (this.platform === "win32" || this.platform === "darwin");
  }

  registerInternalIpc() {
    this.ipcMain.handle("tg:screenCapture:selector:confirm", (event, payload) => {
      const session = this.active;
      if (!session || event.sender.id !== session.webContentsId || payload?.token !== session.token) {
        throw captureError("SCREEN_CAPTURE_UNAVAILABLE", "截图选择会话已失效");
      }
      session.finish({ status: "confirmed", selection: payload.selection, image: session.image });
      return { accepted: true };
    });
    this.ipcMain.handle("tg:screenCapture:selector:cancel", (event, payload) => {
      const session = this.active;
      if (!session || event.sender.id !== session.webContentsId || payload?.token !== session.token) {
        throw captureError("SCREEN_CAPTURE_UNAVAILABLE", "截图选择会话已失效");
      }
      session.finish({ status: "cancelled" });
      return { accepted: true };
    });
  }

  assertPermission() {
    if (this.platform !== "darwin") return;
    const status = this.systemPreferences.getMediaAccessStatus("screen");
    if (status === "denied" || status === "restricted") {
      throw captureError("SCREEN_CAPTURE_PERMISSION_DENIED", "请在系统设置中允许desktop-helpers阅卷录制屏幕，授权后重启客户端");
    }
  }

  async captureDisplay(display) {
    this.assertPermission();
    const hidden = [];
    for (const record of this.previews.values()) {
      if (!record.window.isDestroyed() && record.window.isVisible()) {
        hidden.push(record.window);
        record.window.hide();
      }
    }
    try {
      await new Promise((resolve) => setTimeout(resolve, 50));
      const sources = await this.desktopCapturer.getSources({
        types: ["screen"],
        thumbnailSize: requestThumbnailSize(display),
        fetchWindowIcons: false,
      });
      const source = sources.find((candidate) => String(candidate.display_id) === String(display.id));
      if (!source || source.thumbnail.isEmpty()) {
        if (this.platform === "darwin") {
          throw captureError("SCREEN_CAPTURE_PERMISSION_DENIED", "无法读取屏幕，请检查屏幕录制权限并重启客户端");
        }
        throw captureError("SCREEN_CAPTURE_UNAVAILABLE", "当前屏幕暂时无法截图");
      }
      return source.thumbnail;
    } finally {
      for (const window of hidden) {
        if (!window.isDestroyed()) window.showInactive();
      }
    }
  }

  async selectRegion(display, image) {
    const token = crypto.randomUUID();
    const partition = `screen-capture-selector-${token}`;
    const selector = new this.BrowserWindow({
      ...display.bounds,
      frame: false,
      transparent: false,
      alwaysOnTop: true,
      fullscreenable: false,
      movable: false,
      resizable: false,
      skipTaskbar: true,
      show: false,
      webPreferences: {
        preload: path.join(this.baseDir, "selector-preload.cjs"),
        additionalArguments: [`--capture-token=${token}`],
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        devTools: false,
        partition,
      },
    });
    lockDownLocalWindow(selector);
    selector.setAlwaysOnTop(true, this.platform === "darwin" ? "floating" : "normal");
    if (this.platform === "darwin") {
      selector.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      const originalSignature = displaySignature(display);
      const metricsChanged = (_event, changedDisplay) => {
        if (String(changedDisplay.id) === String(display.id) && displaySignature(changedDisplay) !== originalSignature) {
          finish(null, captureError("SCREEN_CONFIGURATION_CHANGED", "显示器配置已变化，请重新截图"));
        }
      };
      const topologyChanged = () => finish(null, captureError("SCREEN_CONFIGURATION_CHANGED", "显示器配置已变化，请重新截图"));
      const cleanup = () => {
        this.screen.removeListener("display-metrics-changed", metricsChanged);
        this.screen.removeListener("display-added", topologyChanged);
        this.screen.removeListener("display-removed", topologyChanged);
        if (this.active?.token === token) this.active = null;
        if (!selector.isDestroyed()) selector.destroy();
      };
      const finish = (result, error) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (error) reject(error);
        else resolve(result);
      };
      this.active = {
        token,
        webContentsId: selector.webContents.id,
        finish: (result) => finish(result),
      };
      this.screen.on("display-metrics-changed", metricsChanged);
      this.screen.on("display-added", topologyChanged);
      this.screen.on("display-removed", topologyChanged);
      selector.on("closed", () => finish({ status: "cancelled" }));
      selector.webContents.once("did-finish-load", () => {
        const visiblePixelRect = contentBoundsToPixelRect(
          selector.getContentBounds(),
          display.bounds,
          image.getSize(),
        );
        if (!visiblePixelRect) {
          finish(null, captureError("SCREEN_CAPTURE_UNAVAILABLE", "截图选择窗口尺寸无效"));
          return;
        }
        const selectorImage = image.crop(visiblePixelRect);
        if (selectorImage.isEmpty()) {
          finish(null, captureError("SCREEN_CAPTURE_UNAVAILABLE", "截图选择窗口内容为空"));
          return;
        }
        if (this.active?.token === token) this.active.image = selectorImage;
        selector.webContents.send("tg:screenCapture:selector:image", selectorImage.toPNG());
        selector.show();
        selector.focus();
      });
      selector.loadFile(path.join(this.baseDir, "selector.html")).catch(() => {
        finish(null, captureError("SCREEN_CAPTURE_UNAVAILABLE", "截图选择窗口打开失败"));
      });
    });
  }

  createPreview(image, display) {
    if (this.previews.size >= MAX_PREVIEWS) {
      throw captureError("SCREEN_CAPTURE_PREVIEW_LIMIT", `最多可同时置顶 ${MAX_PREVIEWS} 张截图`);
    }
    const size = image.getSize();
    const decodedBytes = size.width * size.height * 4;
    if (size.width * size.height > MAX_IMAGE_PIXELS || this.decodedBytes + decodedBytes > MAX_DECODED_BYTES) {
      throw captureError("SCREEN_CAPTURE_PREVIEW_LIMIT", "置顶截图占用空间已达上限，请先关闭部分截图");
    }
    const id = crypto.randomUUID();
    const png = image.toPNG();
    const bounds = initialPreviewBounds(size, display.workArea, this.previews.size, PREVIEW_TITLEBAR_HEIGHT);
    const window = new this.BrowserWindow({
      ...bounds,
      title: "截图置顶",
      frame: true,
      ...(this.platform === "win32" ? {
        titleBarStyle: "hidden",
        titleBarOverlay: {
          color: "#ffc770",
          symbolColor: "#6f3700",
          height: PREVIEW_TITLEBAR_HEIGHT,
        },
      } : {}),
      autoHideMenuBar: true,
      resizable: true,
      minimizable: true,
      closable: true,
      alwaysOnTop: true,
      show: false,
      backgroundColor: "#fffaf0",
      webPreferences: {
        preload: path.join(this.baseDir, "preview-preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        devTools: false,
        partition: `screen-capture-preview-${id}`,
      },
    });
    lockDownLocalWindow(window);
    window.setMenuBarVisibility(false);
    window.setAlwaysOnTop(true, this.platform === "darwin" ? "floating" : "normal");
    if (this.platform === "darwin") window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    const record = { id, window, png, decodedBytes };
    this.previews.set(id, record);
    this.decodedBytes += decodedBytes;
    window.on("closed", () => {
      const current = this.previews.get(id);
      if (!current) return;
      this.decodedBytes -= current.decodedBytes;
      current.png = null;
      this.previews.delete(id);
    });
    window.webContents.once("did-finish-load", () => {
      if (window.isDestroyed()) return;
      window.webContents.send("tg:screenCapture:preview:image", png);
      window.show();
    });
    window.loadFile(path.join(this.baseDir, "preview.html")).catch(() => window.destroy());
    return id;
  }

  async captureRegionAndPin() {
    if (!this.isAvailable()) throw captureError("SCREEN_CAPTURE_UNAVAILABLE", "当前客户端不支持截图置顶");
    if (this.inProgress) throw captureError("SCREEN_CAPTURE_IN_PROGRESS", "已有截图选择正在进行");
    if (this.previews.size >= MAX_PREVIEWS) throw captureError("SCREEN_CAPTURE_PREVIEW_LIMIT", `最多可同时置顶 ${MAX_PREVIEWS} 张截图`);
    this.inProgress = true;
    try {
      const display = this.screen.getDisplayNearestPoint(this.screen.getCursorScreenPoint());
      const image = await this.captureDisplay(display);
      const result = await this.selectRegion(display, image);
      if (result.status !== "confirmed") return { status: "cancelled" };
      const selectedImage = result.image;
      if (!selectedImage || selectedImage.isEmpty()) return { status: "cancelled" };
      const cropRect = selectionToPixelRect(result.selection, selectedImage.getSize());
      if (!cropRect) return { status: "cancelled" };
      const cropped = selectedImage.crop(cropRect);
      this.createPreview(cropped, display);
      return { status: "pinned" };
    } finally {
      this.inProgress = false;
    }
  }

  async openPermissionSettings() {
    if (this.platform !== "darwin") return { opened: false };
    await this.shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture");
    return { opened: true };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.inProgress = false;
    this.active?.finish({ status: "cancelled" });
    for (const record of this.previews.values()) {
      if (!record.window.isDestroyed()) record.window.destroy();
    }
    this.previews.clear();
    this.decodedBytes = 0;
    this.ipcMain.removeHandler("tg:screenCapture:selector:confirm");
    this.ipcMain.removeHandler("tg:screenCapture:selector:cancel");
  }
}

module.exports = { MAX_DECODED_BYTES, MAX_IMAGE_PIXELS, MAX_PREVIEWS, ScreenCaptureManager, requestThumbnailSize };
