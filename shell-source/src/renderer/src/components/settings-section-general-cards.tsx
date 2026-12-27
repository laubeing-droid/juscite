import type { ReactElement } from 'react'
import { UI_FONT_SCALES, type AppSettingsV1 } from '@shared/app-settings'
import { FolderOpen } from 'lucide-react'
import { SETTINGS_BUTTON_CLASS, SETTINGS_INPUT_CLASS } from '../lib/ui-constants'
import { SettingsCard, SettingRow, Toggle } from './settings-controls'

export function GeneralPreferencesCard({ ctx }: { ctx: Record<string, any> }): ReactElement {
  const { t, form, update, selectControlClass, openOnboardingPreview, pickWorkspace, resetWorkspaceToDefault, workspacePickerError } = ctx
  return (
    <SettingsCard title={t('sectionGeneral')} className="mt-6">
      <SettingRow title={t('language')} description={t('languageDesc')} control={
        <select className={selectControlClass} value={form.locale} onChange={(e) => update({ locale: e.target.value as 'en' | 'zh' })}>
          <option value="en">English</option>
          <option value="zh">简体中文</option>
        </select>
      } />
      {!ctx.hideAppearance ? (
        <SettingRow title={t('theme')} description={t('themeDesc')} control={
          <select className={selectControlClass} value={form.theme} onChange={(e) => update({ theme: e.target.value as AppSettingsV1['theme'] })}>
            <option value="system">{t('themeSystem')}</option>
            <option value="light">{t('themeLight')}</option>
            <option value="dark">{t('themeDark')}</option>
          </select>
        } />
      ) : null}
      <SettingRow title={t('onboardingPreview')} description={t('onboardingPreviewDesc')} control={
        <button type="button" onClick={openOnboardingPreview} className="w-full rounded-xl border border-ds-border bg-ds-card px-3 py-2 text-[14px] font-medium text-ds-ink shadow-sm transition hover:bg-ds-hover">
          {t('onboardingPreviewOpen')}
        </button>
      } />
      {!ctx.hideAppearance ? (
        <SettingRow title={t('fontScale')} description={t('fontScaleDesc')} control={
          <select className={selectControlClass} value={form.uiFontScale} onChange={(e) => update({ uiFontScale: e.target.value as AppSettingsV1['uiFontScale'] })}>
            <option value="small">{t('fontScaleSmall')}</option>
            <option value="medium">{t('fontScaleMedium')}</option>
            <option value="large">{t('fontScaleLarge')}</option>
          </select>
        } />
      ) : null}
      <SettingRow title={t('turnCompleteNotification')} description={t('turnCompleteNotificationDesc')} control={
        <Toggle checked={form.notifications.turnComplete} onChange={(v) => update({ notifications: { turnComplete: v } })} />
      } />
      <SettingRow title={t('workspaceRoot')} description={t('workspaceRootDesc')} control={
        <div className="w-full min-w-[200px] md:max-w-xl">
          <div className="flex items-center gap-2">
            <input className={SETTINGS_INPUT_CLASS} value={form.workspaceRoot} onChange={(e) => update({ workspaceRoot: e.target.value })} placeholder={t('workspaceRootPlaceholder')} />
            <button type="button" onClick={resetWorkspaceToDefault} className={SETTINGS_BUTTON_CLASS}>{t('restoreWorkspaceDefault')}</button>
            <button type="button" onClick={() => void pickWorkspace()} className={SETTINGS_BUTTON_CLASS}>{t('browse')}</button>
          </div>
          {workspacePickerError ? <p role="alert" className="mt-2 text-[13px] leading-5 text-amber-700 dark:text-amber-300">{workspacePickerError}</p> : null}
        </div>
      } />
    </SettingsCard>
  )
}

export function DesktopBehaviorCard({ ctx }: { ctx: Record<string, any> }): ReactElement {
  const { t, form, update } = ctx
  const platform = typeof window !== 'undefined' ? window.dsGui?.platform ?? '' : ''
  const openAtLoginSupported = platform === 'win32' || platform === 'darwin'
  const startMinimizedSupported = platform === 'win32'
  const desktopBehavior = form.appBehavior

  return (
    <SettingsCard title={t('desktopBehavior')} className="mt-6">
      <SettingRow
        title={t('desktopOpenAtLogin')}
        description={openAtLoginSupported ? t('desktopOpenAtLoginDesc') : t('desktopOpenAtLoginUnsupportedDesc')}
        control={
          <Toggle
            checked={desktopBehavior.openAtLogin}
            disabled={!openAtLoginSupported}
            onChange={(v) => update({ appBehavior: { openAtLogin: v, startMinimized: v ? desktopBehavior.startMinimized : false } })}
          />
        }
      />
      <SettingRow
        title={t('desktopStartMinimized')}
        description={desktopBehavior.openAtLogin && startMinimizedSupported ? t('desktopStartMinimizedDesc') : t('desktopStartMinimizedDisabledDesc')}
        control={
          <Toggle
            checked={desktopBehavior.startMinimized}
            disabled={!desktopBehavior.openAtLogin || !startMinimizedSupported}
            onChange={(v) => update({ appBehavior: { startMinimized: v } })}
          />
        }
      />
      <SettingRow
        title={t('desktopCloseToTray')}
        description={t('desktopCloseToTrayDesc')}
        control={<Toggle checked={desktopBehavior.closeToTray} onChange={(v) => update({ appBehavior: { closeToTray: v } })} />}
      />
    </SettingsCard>
  )
}

export function LogAndDiagCard({
  ctx,
  diagExportRow
}: {
  ctx: Record<string, any>
  diagExportRow: ReactElement
}): ReactElement {
  const { t, form, update, selectControlClass, logPath, logDirOpenError, setLogDirOpenError } = ctx
  const openLogDir = async (): Promise<void> => {
    if (typeof window.dsGui?.openLogDir !== 'function') return
    setLogDirOpenError(null)
    try {
      const result = await window.dsGui.openLogDir()
      if (!result.ok) setLogDirOpenError(result.message ?? 'Unknown error')
    } catch (e) {
      setLogDirOpenError(e instanceof Error ? e.message : String(e))
    }
  }

  return (
    <SettingsCard title={t('logTitle')} className="mt-6">
      <SettingRow title={t('logEnabled')} description={t('logEnabledDesc')} control={<Toggle checked={form.log.enabled} onChange={(v) => update({ log: { enabled: v } })} />} />
      <SettingRow title={t('logRetention')} description={t('logRetentionDesc')} control={
        <select className={selectControlClass} value={form.log.retentionDays} onChange={(e) => update({ log: { retentionDays: Number(e.target.value) } })}>
          <option value={1}>{t('logRetentionOne')}</option>
          <option value={2}>{t('logRetentionTwo')}</option>
          <option value={3}>{t('logRetentionThree')}</option>
          <option value={5}>{t('logRetentionFive')}</option>
          <option value={7}>{t('logRetentionSeven')}</option>
        </select>
      } />
      <SettingRow title={t('logDir')} description={t('logDirDesc')} wideControl control={
        <div className="flex w-full min-w-0 flex-col items-start gap-2">
          {logPath ? <code className="block w-full max-w-full break-all rounded-xl bg-[color-mix(in_srgb,var(--ds-bg-main)_70%,transparent)] px-3 py-2 font-mono text-[12px] text-ds-muted shadow-sm">{logPath}</code> : <span className="text-[13px] text-ds-faint">…</span>}
          <button type="button" className="inline-flex items-center gap-1.5 rounded-xl border border-ds-border bg-ds-card px-3 py-1.5 text-[13px] font-medium text-ds-ink shadow-sm transition hover:bg-ds-hover disabled:opacity-50" disabled={typeof window.dsGui?.openLogDir !== 'function'} onClick={() => void openLogDir()}>
            <FolderOpen className="h-4 w-4" />{t('logDirOpen')}
          </button>
          {logDirOpenError ? <p role="alert" className="text-[12px] text-red-700 dark:text-red-300">{logDirOpenError}</p> : null}
        </div>
      } />
      {diagExportRow}
    </SettingsCard>
  )
}

export function AppearanceCards({ ctx }: { ctx: Record<string, any> }): ReactElement {
  const { form, update, selectControlClass } = ctx
  return (
    <>
      <SettingsCard title="外观">
        <p className="mb-4 text-[13px] leading-6 text-ds-muted">保持 MiSans 字体与当前黑白灰色调。下列选项即时应用，自动保存在本机；保存失败会显示原因。</p>
        <SettingRow title="配色" description="沿用当前浅色、深色与跟随系统，不添加彩色纹样。" control={
          <select aria-label="界面配色" className={selectControlClass} value={form.theme} onChange={(e) => update({ theme: e.target.value })}>
            <option value="system">跟随系统</option>
            <option value="light">浅色</option>
            <option value="dark">深色</option>
          </select>
        } />
        <SettingRow title="界面字号" description="正文、表格与表单同步缩放；百分比以当前设计字号为基准。" control={
          <select aria-label="界面字号" className={selectControlClass} value={form.uiFontScale} onChange={(e) => update({ uiFontScale: e.target.value })}>
            {!UI_FONT_SCALES.includes(form.uiFontScale) && <option value={form.uiFontScale}>原有字号（保持当前设置）</option>}
            {UI_FONT_SCALES.map((scale) => <option key={scale} value={scale}>{scale}%{scale === '100' ? '（默认）' : ''}</option>)}
          </select>
        } />
      </SettingsCard>
      <SettingsCard title="文书排版">
        <SettingRow title="Word 打开方式" description="仅对新打开的文书生效；已打开的请关闭后重新打开。" control={
          <select aria-label="文书排版引擎" className={selectControlClass} value={form.documentLayoutEngine || 'modern'} onChange={(e) => update({ documentLayoutEngine: e.target.value })}>
            <option value="modern">新版排版 · Word 版式预览</option>
            <option value="classic">经典排版 · 文字分页回退</option>
          </select>
        } />
        <p className="mt-3 text-[13px] leading-6 text-ds-muted">新版使用现有 Word 版式渲染器。经典方式独立读取正文并作文字分页，适用于版式渲染失败时阅读；不保留原图片、批注、表格线、样式或原页码，不代替完整 Word 编辑器。</p>
      </SettingsCard>
    </>
  )
}
