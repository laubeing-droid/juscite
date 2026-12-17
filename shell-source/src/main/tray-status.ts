/**
 * 系统托盘未读计数与闪烁状态管理（主进程 OS 面）。
 *
 * 来源登记：
 * - 来源仓库与版本：juscite-doc-worker-261205-v1.3.7（无许可文件，按业主 2026-12-08 照搬并综合优化决定）
 * - 原文件路径：source/out-tests/main/trayService.js、source/out-tests/main/trayService.shared.js
 * - 改动说明：提取 buildTrayTooltip / stopFlash / toggleFlash / syncTrayState 四函数，
 *   移除原 db/reminderService/deadlineService/settingsService/SQL 依赖，
 *   改为纯 OS 显示状态机（只接收 { count, enabled } 与当前 Electron Tray 实例），
 *   macOS 分支保持 tooltip 且不闪烁，新增 disposeTrayStatus() 清理定时器。
 * - P13-W175（K0043）追加：施工单点名接线面 setTrayStatus／clearTrayStatus
 *   （薄委托既有状态机，未新增第二套实现）。
 */
import { nativeImage, type NativeImage, type Tray } from 'electron';

/** 应用名（0 条未查看或关闭开关时 tooltip 显示） */
export const TRAY_APP_NAME = 'Juscite';

/** 闪烁切换周期（500ms） */
const FLASH_INTERVAL_MS = 500;

export interface TrayStatusInput {
  count: number;
  enabled: boolean;
}

let activeTray: Tray | null = null;
let baseIcon: NativeImage | null = null;
let flashTimer: ReturnType<typeof setInterval> | null = null;
let showingEmpty = false;
let lastState: TrayStatusInput = { count: 0, enabled: false };

/**
 * 托盘 tooltip 文案纯函数。
 * 口径：未查看 0 条 → 应用名；>0 → 「N 条未查看期限提醒」。
 */
export function buildTrayTooltip(count: number): string {
  const safeCount = Number.isInteger(count) && count > 0 ? count : 0;
  return safeCount > 0 ? `${safeCount} 条未查看期限提醒` : TRAY_APP_NAME;
}

/** 停止闪烁并还原常驻图标（幂等） */
export function stopFlash(tray: Tray | null = activeTray): void {
  const wasFlashing = flashTimer !== null || showingEmpty;
  if (flashTimer !== null) {
    clearInterval(flashTimer);
    flashTimer = null;
  }
  showingEmpty = false;
  if (wasFlashing && tray && !tray.isDestroyed() && baseIcon) {
    tray.setImage(baseIcon);
  }
}

/** 闪烁一拍：在常驻图标与空图标间切换 */
export function toggleFlash(tray: Tray | null = activeTray): void {
  if (!tray || tray.isDestroyed() || !baseIcon) return;
  showingEmpty = !showingEmpty;
  tray.setImage(showingEmpty ? nativeImage.createEmpty() : baseIcon);
}

/** 绑定当前单 Tray 实例与常驻图标（供 ensureTray 调用） */
export function bindTrayInstance(tray: Tray, icon: NativeImage): void {
  activeTray = tray;
  baseIcon = icon;
  syncTrayState(lastState, tray);
}

/**
 * 依据「未查看数 + 开关」同步闪烁与 tooltip。
 * - count=0 或 enabled=false → 停闪烁、tooltip 恢复应用名
 * - macOS 不做闪烁（仅更新 tooltip）
 */
export function syncTrayState(
  state: TrayStatusInput,
  tray: Tray | null = activeTray,
  platform: NodeJS.Platform = process.platform
): void {
  const count = Number.isInteger(state.count) && state.count > 0 ? state.count : 0;
  const enabled = Boolean(state.enabled);
  lastState = { count, enabled };

  const targetTray = tray ?? activeTray;
  if (!targetTray || targetTray.isDestroyed()) return;
  activeTray = targetTray;

  const supportsTrayFlash = platform !== 'darwin';
  const shouldFlash = count > 0 && enabled && supportsTrayFlash;

  if (shouldFlash && flashTimer === null) {
    flashTimer = setInterval(() => toggleFlash(targetTray), FLASH_INTERVAL_MS);
  } else if (!shouldFlash) {
    stopFlash(targetTray);
  }

  targetTray.setToolTip(buildTrayTooltip(enabled ? count : 0));
}

/** 退出清理：停闪烁并清 interval */
export function disposeTrayStatus(): void {
  stopFlash(activeTray);
  activeTray = null;
  baseIcon = null;
}

/**
 * P13-W175（K0043）接线面：施工单点名的 setTrayStatus／clearTrayStatus 导出。
 * 功能与既有 syncTrayState／disposeTrayState 相同，按施工单「功能相同的直接
 * 复用不重复写」薄委托，不另起第二套状态机：
 * - setTrayStatus({ unreadCount, enabled }) 只改 tooltip 与图标（含未读闪烁）；
 * - clearTrayStatus() 清 timer 与模块内 Tray 引用（Tray 本体 destroy 仍由
 *   宿主 index.ts 退出钩子完成）。
 */
export function setTrayStatus(status: { unreadCount: number; enabled: boolean }): void {
  syncTrayState({ count: Number(status?.unreadCount), enabled: status?.enabled === true });
}

export function clearTrayStatus(): void {
  disposeTrayStatus();
}
