/**
 * Windows 通知 AUMID 登记（P13-W33 / A0578）。
 *
 * 来源：juscite-workspace-syncAI-261206-v1.2.3 `source/src/aumid.js:15-33` 的
 * `registerAumid(app, iconPath)` 短逻辑（该仓 package.json 标 UNLICENSED，
 * source 目录无 LICENSE/NOTICE/AUTHOR 文件；按业主 2026-12-08 取材决定复制原件后
 * 适配；完整来源登记见 plugins/dsh-engine/PROVENANCE.md 的 P13-W33 节）。
 * 适配点：
 *   - APP_ID 取本产品打包真源（electron-builder.yml appId），不引workspace-sync ID；
 *   - 图标由调用方复制到 userData 真实文件后传入（asar 内系统读不到）；
 *   - 开始菜单已有匹配快捷方式时跳过 HKCU 兜底（不重写；沿用源只查存在不验内部 AUMID 的口径）；
 *   - execFile 回调错误落本地具名诊断，不吞、不谎报登记成功；
 *   - 非 Windows 无操作。
 */
import { execFile } from 'node:child_process';
import { copyFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

/** 打包 appId 真源（= packaging/repack/electron-builder.yml `appId`）。 */
export const PACKAGED_APP_ID = 'com.laubeing-droid.juscite';
/** 通知顶部显示的 Juscite 应用名（= electron-builder.yml `productName`）。 */
export const APP_DISPLAY_NAME = 'Juscite';
/** 复制进 userData 的图标文件名（真实文件路径，系统才读得到）。 */
export const NOTIFICATION_ICON_FILE = 'juscite-notification-icon.png';

export interface RegisterAumidOptions {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  existsSync?: (path: string) => boolean;
  execFile?: typeof execFile;
  log?: (message: string) => void;
  appId?: string;
}

/**
 * 启动期统一 AUMID 真源：打包 appId 为准；旧运行值不一致时具名告警（迁移口径）。
 * 相同值直接返回（不产生日志）。
 */
export function resolveAumidAppId(runtimeAppId: string, packagedAppId: string, log: (message: string) => void): string {
  if (runtimeAppId === packagedAppId) return packagedAppId;
  log(`aumid: legacy_app_user_model_id_mismatch runtime=${runtimeAppId} packaged=${packagedAppId}; using packaged appId`);
  return packagedAppId;
}

/** 把来源图标复制成 userData 下的真实文件并返回目标路径（失败由调用方捕获并具名记录）。 */
export function copyNotificationIcon(sourcePath: string, userDataPath: string): string {
  const target = join(userDataPath, NOTIFICATION_ICON_FILE);
  copyFileSync(sourcePath, target);
  return target;
}

/**
 * 登记 Windows 通知顶部显示名/图标：
 * 1) app.setAppUserModelId(打包 appId)；
 * 2) APPDATA/ProgramData 开始菜单已有 `Juscite.lnk` → 直接跳过（不重写注册表）；
 * 3) 否则对 `HKCU\Software\Classes\AppUserModelId\<appId>` 写 DisplayName（及可选 IconUri）。
 */
export function registerAumid(
  app: { setAppUserModelId(id: string): void },
  iconPath: string | undefined,
  options: RegisterAumidOptions = {}
): void {
  if ((options.platform ?? process.platform) !== 'win32') return;
  const appId = options.appId ?? PACKAGED_APP_ID;
  const env = options.env ?? process.env;
  const hasFile = options.existsSync ?? existsSync;
  const run = options.execFile ?? execFile;
  const log = options.log ?? (() => {});
  app.setAppUserModelId(appId);
  const shortcutDirs = [env['APPDATA'], env['ProgramData']].filter(
    (dir): dir is string => typeof dir === 'string' && dir.length > 0
  );
  const shortcuts = shortcutDirs.map((dir) =>
    join(dir, 'Microsoft', 'Windows', 'Start Menu', 'Programs', `${APP_DISPLAY_NAME}.lnk`)
  );
  if (shortcuts.some((shortcut) => hasFile(shortcut))) return;
  const values: Array<[string, string]> = [['DisplayName', APP_DISPLAY_NAME]];
  if (iconPath) values.push(['IconUri', iconPath]);
  const key = `HKCU\\Software\\Classes\\AppUserModelId\\${appId}`;
  for (const [name, value] of values) {
    const report = (error: Error | null): void => {
      if (error) log(`aumid: registry_write_failed (${name}) ${error.message || String(error)}`);
    };
    try {
      run('reg', ['add', key, '/v', name, '/t', 'REG_SZ', '/d', value, '/f'], { windowsHide: true }, report);
    } catch (error) {
      report(error instanceof Error ? error : new Error(String(error)));
    }
  }
}
