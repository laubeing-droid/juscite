import type { ReactElement } from 'react'
import { UI_FONT_SCALES } from '@shared/app-settings'
import { AirplaneModeCard, GeneralSettingsSection } from './settings-section-general'
import { SettingRow, SettingsCard } from './settings-controls'

export function AppearanceSettingsSection({ ctx }: { ctx: Record<string, any> }): ReactElement {
  const { form, update, selectControlClass } = ctx
  return <div className="space-y-5">
    <AirplaneModeCard t={ctx.t} />
    <SettingsCard title="外观"><p className="mb-4 text-[13px] leading-6 text-ds-muted">保持 MiSans 字体与当前黑白灰色调。下列选项即时应用，自动保存在本机；保存失败会显示原因。</p>
      <SettingRow title="配色" description="沿用当前浅色、深色与跟随系统，不添加彩色纹样。" control={<select aria-label="界面配色" className={selectControlClass} value={form.theme} onChange={event => update({ theme: event.target.value })}><option value="system">跟随系统</option><option value="light">浅色</option><option value="dark">深色</option></select>} />
      <SettingRow title="界面字号" description="正文、表格与表单同步缩放；百分比以当前设计字号为基准。" control={<select aria-label="界面字号" className={selectControlClass} value={form.uiFontScale} onChange={event => update({ uiFontScale: event.target.value })}>{!UI_FONT_SCALES.includes(form.uiFontScale) && <option value={form.uiFontScale}>原有字号（保持当前设置）</option>}{UI_FONT_SCALES.map(scale => <option key={scale} value={scale}>{scale}%{scale === '100' ? '（默认）' : ''}</option>)}</select>} />
    </SettingsCard>
    <SettingsCard title="文书排版"><SettingRow title="Word 打开方式" description="仅对新打开的文书生效；已打开的请关闭后重新打开。" control={<select aria-label="文书排版引擎" className={selectControlClass} value={form.documentLayoutEngine || 'modern'} onChange={event => update({ documentLayoutEngine: event.target.value })}><option value="modern">新版排版 · Word 版式预览</option><option value="classic">经典排版 · 文字分页回退</option></select>} /><p className="mt-3 text-[13px] leading-6 text-ds-muted">新版使用现有 Word 版式渲染器。经典方式独立读取正文并作文字分页，适用于版式渲染失败时阅读；不保留原图片、批注、表格线、样式或原页码，不代替完整 Word 编辑器。</p></SettingsCard>
    <details className="rounded-md border border-ds-border p-4"><summary className="cursor-pointer text-[14px] font-medium text-ds-ink">通用与高级设置</summary><div className="mt-4"><GeneralSettingsSection ctx={{ ...ctx, hideAppearance: true }} /></div></details>
    <p className="text-xs leading-6 text-ds-muted">本软件界面使用小米提供的 MiSans 与 MiSans L3 字体，保留原字体及其许可协议。</p>
  </div>
}
